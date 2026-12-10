import json

from django import forms
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from cloudmedia import CloudMediaError, WebhookSignatureError, construct_webhook_event
from cloudmedia.django.helpers import get_client

from .models import Product


class ProductForm(forms.ModelForm):
    class Meta:
        model = Product
        fields = ["name", "photo", "spec_sheet"]


def product_list(request: HttpRequest) -> HttpResponse:
    return render(request, "catalog/product_list.html", {"products": Product.objects.all()[:50]})


@login_required
def product_create(request: HttpRequest) -> HttpResponse:
    # Server-side upload through the storage backend (the file passes through Django).
    form = ProductForm(request.POST or None, request.FILES or None)
    if request.method == "POST" and form.is_valid():
        form.save()
        return redirect("catalog:list")
    return render(request, "catalog/product_form.html", {"form": form})


@login_required
@require_POST
def upload_token(request: HttpRequest) -> JsonResponse:
    """Direct browser → CloudMedia uploads: hand out a short-lived, constrained token (never the secret)."""
    try:
        body = json.loads(request.body or b"{}")
    except ValueError:
        return JsonResponse({"error": "Invalid JSON"}, status=400)
    if int(body.get("size") or 0) > 20 * 1024 * 1024:
        return JsonResponse({"error": "File too large"}, status=413)
    try:
        token = get_client().create_upload_token(
            folder=f"django/users/{request.user.pk}",
            max_bytes=20 * 1024 * 1024,
            allowed_formats=["jpg", "png", "webp"],
            expires_in=600,
        )
    except CloudMediaError as err:
        return JsonResponse({"error": "Could not create upload token", "requestId": err.request_id}, status=502)
    return JsonResponse(token)


@csrf_exempt
@require_POST
def cloudmedia_webhook(request: HttpRequest) -> HttpResponse:
    try:
        event = construct_webhook_event(request.body, request.headers.get("X-CloudMedia-Signature"), settings.CLOUDMEDIA_WEBHOOK_SECRET)
    except WebhookSignatureError:
        return HttpResponse(status=400)
    if event["event"] == "asset.quarantined":
        # The malware scanner rejected an upload: clean up references to it.
        public_id = event["data"].get("publicId")
        if public_id:
            Product.objects.filter(photo__startswith=public_id).delete()
    return HttpResponse(status=204)
