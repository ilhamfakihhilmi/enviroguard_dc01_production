###############################################################################
#  VM-TRAPPER  ·  Grafana Flux Queries & ACE.SVG Panel Configuration
#  Target  : InfluxDB bucket "datacenter_environment"
#  Panel   : ACE.SVG / FlowCharting / Flowchart plugin
###############################################################################

# ═══════════════════════════════════════════════════════════════════════════
#  QUERY 1:  TEMPERATURE HEATMAP — Last reading per sensor, all zones
# ═══════════════════════════════════════════════════════════════════════════
# Use this as the primary data source in the ACE.SVG panel.
# The "svg_element_id" tag is the JOIN KEY that maps to XML IDs in the SVG.

## --- Flux Query A: Temperature (all zones) ---
## Grafana Variable:  $zone = ZONE-A | ZONE-B | ALL

# from(bucket: "datacenter_environment")
#   |> range(start: -10m)
#   |> filter(fn: (r) => r._measurement == "env_temperature")
#   |> filter(fn: (r) => r._field == "temperature_c")
#   |> filter(fn: (r) => r.zone == "${zone}" or "${zone}" == "ALL")
#   |> last()
#   |> map(fn: (r) => ({
#        _value:          r._value,
#        svg_element_id:  r.svg_element_id,
#        sensor_id:       r.sensor_id,
#        coord_x:         r.coord_x,
#        coord_y:         r.coord_y,
#        rack_elevation:  r.rack_elevation,
#        zone:            r.zone,
#        aisle:           r.aisle,
#        row:             r.row,
#        rack_number:     r.rack_number,
#   }))


# ═══════════════════════════════════════════════════════════════════════════
#  QUERY 2:  HUMIDITY — Last reading per sensor
# ═══════════════════════════════════════════════════════════════════════════

# from(bucket: "datacenter_environment")
#   |> range(start: -10m)
#   |> filter(fn: (r) => r._measurement == "env_humidity")
#   |> filter(fn: (r) => r._field == "humidity_rh")
#   |> filter(fn: (r) => r.zone == "${zone}" or "${zone}" == "ALL")
#   |> last()
#   |> map(fn: (r) => ({
#        _value:          r._value,
#        svg_element_id:  r.svg_element_id,
#        sensor_id:       r.sensor_id,
#        coord_x:         r.coord_x,
#        coord_y:         r.coord_y,
#        zone:            r.zone,
#   }))


# ═══════════════════════════════════════════════════════════════════════════
#  QUERY 3:  POWER — Total watts per rack (sum both PDU phases)
# ═══════════════════════════════════════════════════════════════════════════

# from(bucket: "datacenter_environment")
#   |> range(start: -10m)
#   |> filter(fn: (r) => r._measurement == "pdu_power")
#   |> filter(fn: (r) => r._field == "power_w")
#   |> last()
#   |> group(columns: ["row", "rack_number"])
#   |> sum()
#   |> map(fn: (r) => ({
#        _value:      r._value,
#        row:         r.row,
#        rack_number: r.rack_number,
#   }))


# ═══════════════════════════════════════════════════════════════════════════
#  QUERY 4:  HISTORICAL TREND — 5-min avg temperature over 24h per zone
# ═══════════════════════════════════════════════════════════════════════════

# from(bucket: "datacenter_environment")
#   |> range(start: -24h)
#   |> filter(fn: (r) => r._measurement == "env_temperature")
#   |> filter(fn: (r) => r._field == "temperature_c")
#   |> filter(fn: (r) => r.zone == "${zone}")
#   |> aggregateWindow(every: 5m, fn: mean, createEmpty: false)
#   |> yield(name: "trend")


# ═══════════════════════════════════════════════════════════════════════════
#  QUERY 5:  ALERTS — Sensors currently above threshold
# ═══════════════════════════════════════════════════════════════════════════

# threshold_warning  = 28.0
# threshold_critical = 32.0
#
# from(bucket: "datacenter_environment")
#   |> range(start: -10m)
#   |> filter(fn: (r) => r._measurement == "env_temperature")
#   |> filter(fn: (r) => r._field == "temperature_c")
#   |> last()
#   |> filter(fn: (r) => r._value >= 28.0)
#   |> map(fn: (r) => ({
#        sensor_id:       r.sensor_id,
#        svg_element_id:  r.svg_element_id,
#        temperature_c:   r._value,
#        zone:            r.zone,
#        row:             r.row,
#        rack_number:     r.rack_number,
#        severity:        if r._value >= 32.0 then "CRITICAL"
#                         else if r._value >= 28.0 then "WARNING"
#                         else "NORMAL",
#   }))
#   |> sort(columns: ["temperature_c"], desc: true)


# ═══════════════════════════════════════════════════════════════════════════
#  QUERY 6:  PUE CALCULATION  (Site-level)
# ═══════════════════════════════════════════════════════════════════════════
# PUE = Total Facility Power / IT Equipment Power
# This requires a separate measurement for facility power (UPS, chillers)
# For now this is a placeholder showing the pattern.

# it_load = from(bucket: "datacenter_environment")
#   |> range(start: -10m)
#   |> filter(fn: (r) => r._measurement == "pdu_power")
#   |> filter(fn: (r) => r._field == "power_w")
#   |> last()
#   |> group()
#   |> sum()
#
# facility_load = from(bucket: "datacenter_environment")
#   |> range(start: -10m)
#   |> filter(fn: (r) => r._measurement == "facility_power")
#   |> filter(fn: (r) => r._field == "total_power_w")
#   |> last()
#
# join(tables: {it: it_load, fac: facility_load}, on: ["_stop"])
#   |> map(fn: (r) => ({ pue: r._value_fac / r._value_it }))
