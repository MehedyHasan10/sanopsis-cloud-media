from django.urls import path

from . import views

app_name = "catalog"

urlpatterns = [
    path("", views.product_list, name="list"),
    path("new/", views.product_create, name="create"),
    path("upload-token/", views.upload_token, name="upload-token"),
    path("webhooks/cloudmedia/", views.cloudmedia_webhook, name="webhook"),
]
