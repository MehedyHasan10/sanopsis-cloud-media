"""Cross-language contract: every case in sdks/test-vectors.json (shared with the JS/PHP/Dart SDKs)."""

import unittest

from _support import VECTORS

import cloudmedia
from cloudmedia import CloudMedia


def config(extra=None):
    cfg = dict(VECTORS["config"])
    cfg.update(extra or {})
    return cfg


def client(extra=None):
    c = config(extra)
    return CloudMedia(media_url=c["mediaUrl"], cloud_name=c["cloudName"], api_key=c["apiKey"], api_secret=c["apiSecret"])


class TransformationVectors(unittest.TestCase):
    def test_transformations(self):
        for case in VECTORS["transformations"]:
            with self.subTest(case["name"]):
                self.assertEqual(cloudmedia.build_transformation(case["options"]), case["expected"])

    def test_transformation_errors(self):
        for case in VECTORS["transformationErrors"]:
            with self.subTest(case["name"]):
                with self.assertRaises(cloudmedia.TransformationError):
                    cloudmedia.build_transformation(case["options"])


class UrlVectors(unittest.TestCase):
    def test_urls(self):
        for case in VECTORS["urls"]:
            with self.subTest(case["name"]):
                self.assertEqual(client(case.get("config")).url(case["publicId"], **case["options"]), case["expected"])

    def test_signed_urls(self):
        for case in VECTORS["signedUrls"]:
            with self.subTest(case["name"]):
                cfg = config(case.get("config"))
                self.assertEqual(cloudmedia.delivery_signature_payload(case["path"], case["options"]["expiresAt"], cfg["apiKey"]), case["payload"])
                self.assertEqual(client(case.get("config")).url(case["publicId"], **case["options"]), case["expected"])
                opts = {k: v for k, v in case["options"].items() if k != "signed"}
                self.assertEqual(client(case.get("config")).signed_url(case["publicId"], **opts), case["expected"])

    def test_srcsets(self):
        for case in VECTORS["srcsets"]:
            with self.subTest(case["name"]):
                opts = dict(case["options"])
                widths = opts.pop("widths", None)
                self.assertEqual(client().srcset(case["publicId"], widths=widths, **opts), case["expected"])


class SignatureVectors(unittest.TestCase):
    def test_upload_signatures(self):
        cfg = config()
        for case in VECTORS["uploadSignatures"]:
            with self.subTest(case["name"]):
                self.assertEqual(cloudmedia.upload_signature_payload(case["params"]), case["payload"])
                signed = cloudmedia.sign_upload_params(cfg["apiKey"], cfg["apiSecret"], case["params"])
                self.assertEqual(signed, case["signedParams"])
                self.assertEqual(signed["signature"], case["signature"])
                self.assertEqual(client().sign_upload_params(case["params"]), case["signedParams"])

    def test_webhooks(self):
        secret = VECTORS["webhooks"]["secret"]
        for case in VECTORS["webhooks"]["cases"]:
            with self.subTest(case["name"]):
                kwargs = {"now": case["now"]}
                if "tolerance" in case:
                    kwargs["tolerance"] = case["tolerance"]
                self.assertEqual(cloudmedia.verify_webhook_signature(case["body"], case["header"], secret, **kwargs), case["valid"])
                self.assertEqual(cloudmedia.verify_webhook_signature(case["body"].encode("utf-8"), case["header"], secret, **kwargs), case["valid"])


if __name__ == "__main__":
    unittest.main()
