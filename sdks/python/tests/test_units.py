"""Pure-function tests: transformations, URL building, signing, webhooks, multipart encoding."""

import hashlib
import hmac
import io
import json
import os
import tempfile
import unittest

from _support import Recorded

import cloudmedia
from cloudmedia import CloudMedia, TransformationError
from cloudmedia.multipart import MultipartBody, to_file_part
from cloudmedia.transformation import format_number


class FormatNumberTests(unittest.TestCase):
    def test_matches_js_round_and_string(self):
        cases = {
            2: "2", 2.0: "2", 0.5: "0.5", 1.7777777: "1.7778", 5.12345: "5.1235", 0.00004: "0", -0.00006: "-0.0001",
            -1.23455: "-1.2345", 166.5: "166.5", 0.0001: "0.0001", 1234567.12345: "1234567.1235", 29.97: "29.97",
        }
        for value, expected in cases.items():
            with self.subTest(value):
                self.assertEqual(format_number(value), expected)


class TransformationTests(unittest.TestCase):
    def test_snake_case_aliases(self):
        self.assertEqual(
            cloudmedia.build_transformation({"aspect_ratio": "16:9", "crop": "fill", "width": 800, "start_offset": 1}),
            "w_800,ar_1.7778,c_fill,so_1",
        )
        self.assertEqual(cloudmedia.build_transformation({"watermark": {"public_id": "a/b", "opacity": 40}}), "wm_a:b,wmo_40")

    def test_chain_and_raw(self):
        self.assertEqual(cloudmedia.build_transformation(["/w_100/", {"effect": "negate"}]), "w_100/e_negate")
        self.assertEqual(cloudmedia.build_transformation(None), "")
        self.assertEqual(cloudmedia.build_transformation([]), "")

    def test_errors(self):
        for bad in ({"width": "abc"}, {"bitrate": "fast"}, {"border": "nounderscore"}, {"text": ""}, {"aspectRatio": "0:9"}):
            with self.subTest(bad):
                with self.assertRaises(TransformationError):
                    cloudmedia.build_transformation(bad)

    def test_url_options(self):
        cm = CloudMedia(media_url="https://m.example.com/", cloud_name="acme")
        self.assertEqual(cm.url("a b/c", format="JPEG"), "https://m.example.com/acme/a%20b/c.jpg")
        self.assertEqual(cm.url("x", resource_type="video", expires_in=5), "https://m.example.com/acme/videos/x")
        with self.assertRaises(TransformationError):
            cm.url("x", widht=3)
        with self.assertRaises(cloudmedia.ConfigurationError):
            cm.url("x", signed=True)
        with self.assertRaises(cloudmedia.ConfigurationError):
            CloudMedia().url("x")

    def test_signed_url_expires_in(self):
        cm = CloudMedia(media_url="https://m.example.com", cloud_name="acme", api_key="k", api_secret="s")
        url = cloudmedia.build_url("doc", media_url=cm.media_url, cloud_name="acme", api_key="k", api_secret="s", signed=True, expires_in=60, now=1000.9)
        self.assertIn("?exp=1060&sig=", url)
        payload = "k\n/acme/doc\n1060".encode()
        sig = cloudmedia.delivery.base64url(hmac.new(b"s", payload, hashlib.sha256).digest())
        self.assertTrue(url.endswith(f"sig={sig}&key=k"))


class WebhookTests(unittest.TestCase):
    def test_construct_event_and_sign(self):
        body = json.dumps({"id": "evt", "event": "asset.processed", "data": {"id": "a1"}})
        header = cloudmedia.sign_webhook_payload(body, "whsec", timestamp=1700000000)
        event = cloudmedia.construct_webhook_event(body, header, "whsec", now=1700000100)
        self.assertEqual(event["event"], "asset.processed")
        with self.assertRaises(cloudmedia.WebhookSignatureError):
            cloudmedia.construct_webhook_event(body + " ", header, "whsec", now=1700000100)
        with self.assertRaises(cloudmedia.WebhookSignatureError):
            cloudmedia.construct_webhook_event(body, header, "whsec", now=1700000301)
        self.assertTrue(cloudmedia.verify_webhook_signature(body, header, "whsec", now=0, tolerance=None))
        self.assertEqual(cloudmedia.parse_signature_header("t=1, v1=" + "a" * 64 + ",v0=zz"), (1, ["a" * 64]))


class MultipartTests(unittest.TestCase):
    def parse(self, body: MultipartBody):
        data = body.to_bytes()
        self.assertEqual(len(data), body.content_length())
        return Recorded("POST", "/", {}, {"content-type": body.content_type}, data).multipart()

    def test_fields_before_file_and_round_trip(self):
        part = to_file_part(b"\x00\x01binary\r\n--", filename='we"ird name.png')
        body = MultipartBody([("folder", "a/b"), ("title", "Café ☕")], [("file", part)])
        parts = self.parse(body)
        self.assertEqual([p["name"] for p in parts], ["folder", "title", "file"])
        self.assertEqual(parts[1]["value"], "Café ☕")
        self.assertEqual(parts[2]["content"], b"\x00\x01binary\r\n--")
        self.assertEqual(parts[2]["type"], "image/png")

    def test_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "clip.mp4")
            with open(path, "wb") as fh:
                fh.write(b"x" * 1000)
            p = to_file_part(path)
            self.assertEqual((p.filename, p.size, p.content_type), ("clip.mp4", 1000, "video/mp4"))
            self.assertEqual(b"".join(p.chunks()), b"x" * 1000)
            with open(path, "rb") as fh:
                fh.read(10)
                q = to_file_part(fh)
                self.assertEqual((q.filename, q.size), ("clip.mp4", 990))
                self.assertEqual(b"".join(q.chunks()), b"x" * 990)
                self.assertEqual(b"".join(q.chunks()), b"x" * 990, "re-readable for retries")
        stream = to_file_part(io.BufferedReader(io.BytesIO(b"abc")), filename="a.txt")
        self.assertEqual(b"".join(stream.chunks()), b"abc")

    def test_upload_fields_order_and_values(self):
        fields = cloudmedia.upload_fields(
            {"eager": [{"width": 300, "crop": "fill"}, "w_600"], "tags": ["a", "b"], "overwrite": False, "alt_text": "x", "folder": "f", "wait": True}
        )
        self.assertEqual(fields, [("folder", "f"), ("tags", "a,b"), ("altText", "x"), ("overwrite", "false"), ("eager", "w_300,c_fill;w_600"), ("wait", "true")])
        with self.assertRaises(cloudmedia.CloudMediaError):
            cloudmedia.upload_fields({"folderr": "x"})


if __name__ == "__main__":
    unittest.main()
