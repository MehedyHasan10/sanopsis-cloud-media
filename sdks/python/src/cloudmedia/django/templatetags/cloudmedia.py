"""Template tags: ``{% load cloudmedia %}``.

    {% cloudmedia_url product.photo width=600 crop="fill" format="webp" %}
    {% cloudmedia_url "products/shoe.jpg" transformation="e_grayscale" %}
    <img srcset="{% cloudmedia_srcset product.photo widths='320,640,960' crop='fill' aspect_ratio='4:3' %}" ...>
    {% cloudmedia_image product.photo alt=product.name width=400 height=300 crop="fill" %}
    {{ product.photo|cloudmedia:"w_300,h_300,c_thumb,g_auto" }}

Values may be a FieldFile/ImageFieldFile, an asset dict, or a stored name / public id string.
Option names may be snake_case (``aspect_ratio``) or camelCase.
"""

from __future__ import annotations

from typing import Any

from django import template  # type: ignore
from django.utils.safestring import mark_safe  # type: ignore

from ..helpers import image_tag, media_url, parse_widths, srcset

register = template.Library()


@register.simple_tag
def cloudmedia_url(value: Any, **options: Any) -> str:
    return media_url(value, **options)


@register.simple_tag
def cloudmedia_srcset(value: Any, widths: Any = None, **options: Any) -> str:
    return srcset(value, widths=parse_widths(widths), **options)


@register.simple_tag
def cloudmedia_image(value: Any, alt: str = "", width: Any = None, height: Any = None, sizes: Any = None, widths: Any = None, css_class: Any = None, **options: Any) -> str:
    return mark_safe(  # noqa: S308 - every attribute value is HTML-escaped by image_tag
        image_tag(value, alt=alt, width=int(width) if width else None, height=int(height) if height else None, sizes=sizes, widths=widths, css_class=css_class, **options)
    )


@register.filter(name="cloudmedia")
def cloudmedia_filter(value: Any, transformation: str = "") -> str:
    return media_url(value, transformation=transformation or None)
