from django.urls import path

from .views import geocode_view, health_check, plan_routes_view, reverse_geocode_view

urlpatterns = [
    path("health/", health_check, name="health-check"),
    path("geocode/", geocode_view, name="geocode"),
    path("reverse-geocode/", reverse_geocode_view, name="reverse-geocode"),
    path("routes/plan/", plan_routes_view, name="plan-routes"),
]
