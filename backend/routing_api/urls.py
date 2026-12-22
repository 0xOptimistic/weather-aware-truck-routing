"""Root URL configuration serving the REST API plus built React SPA and SEO assets."""

from __future__ import annotations

import mimetypes
from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404, HttpRequest, HttpResponse
from django.urls import include, path, re_path

SEO_CONTENT_TYPES = {
    "robots.txt": "text/plain; charset=utf-8",
    "sitemap.xml": "application/xml; charset=utf-8",
    "site.webmanifest": "application/manifest+json; charset=utf-8",
    "favicon.svg": "image/svg+xml",
    "og-image.png": "image/png",
}


def _serve_dist_file(file_path: Path, cache_control: str, content_type: str | None = None):
    if not file_path.is_file():
        raise Http404("Asset not found")
    guessed_type = content_type or mimetypes.guess_type(str(file_path))[0]
    response = FileResponse(file_path.open("rb"), content_type=guessed_type)
    response["Cache-Control"] = cache_control
    return response


def serve_seo_asset(request: HttpRequest, filename: str) -> HttpResponse:
    dist_dir: Path = settings.FRONTEND_DIST_DIR
    file_path = dist_dir / filename
    content_type = SEO_CONTENT_TYPES.get(filename)
    cache_control = "public, max-age=86400"
    return _serve_dist_file(file_path, cache_control=cache_control, content_type=content_type)


def serve_hashed_asset(request: HttpRequest, asset_path: str) -> HttpResponse:
    dist_root = (settings.FRONTEND_DIST_DIR / "assets").resolve()
    target = (dist_root / asset_path).resolve()
    if not str(target).startswith(str(dist_root)) or not target.is_file():
        raise Http404("Asset not found")
    return _serve_dist_file(
        target,
        cache_control="public, max-age=31536000, immutable",
    )


def serve_spa_index(request: HttpRequest) -> HttpResponse:
    index_path: Path = settings.FRONTEND_DIST_DIR / "index.html"
    if not index_path.is_file():
        return HttpResponse(
            "Frontend build not found. Run `npm run build` in frontend/ or use Vite dev server.",
            status=503,
            content_type="text/plain; charset=utf-8",
        )
    return _serve_dist_file(
        index_path,
        cache_control="no-cache",
        content_type="text/html; charset=utf-8",
    )


urlpatterns = [
    path("api/", include("router.urls")),
    path("robots.txt", serve_seo_asset, {"filename": "robots.txt"}),
    path("sitemap.xml", serve_seo_asset, {"filename": "sitemap.xml"}),
    path("site.webmanifest", serve_seo_asset, {"filename": "site.webmanifest"}),
    path("favicon.svg", serve_seo_asset, {"filename": "favicon.svg"}),
    path("og-image.png", serve_seo_asset, {"filename": "og-image.png"}),
    re_path(r"^assets/(?P<asset_path>.+)$", serve_hashed_asset),
    re_path(r"^(?!api/).*$", serve_spa_index),
]
