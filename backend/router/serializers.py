from rest_framework import serializers


class RoutePlanRequestSerializer(serializers.Serializer):
    origin = serializers.CharField(max_length=255)
    destination = serializers.CharField(max_length=255)
    departure_time = serializers.DateTimeField()
    load_weight_lb = serializers.FloatField(min_value=0, max_value=200_000)
    sampling_interval_miles = serializers.ChoiceField(choices=[10, 25, 50], default=25)
    origin_coords = serializers.ListField(
        child=serializers.FloatField(), min_length=2, max_length=2, required=False
    )
    destination_coords = serializers.ListField(
        child=serializers.FloatField(), min_length=2, max_length=2, required=False
    )
