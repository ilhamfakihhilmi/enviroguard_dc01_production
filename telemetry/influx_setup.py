#!/usr/bin/env python3
"""
VM-TRAPPER · InfluxDB Bootstrap Script
=======================================
Creates the required InfluxDB v2 buckets, retention policies,
and validates the schema before the pipeline starts.

Run once during initial deployment:
    python3 influx_setup.py
"""

import os
import sys
from datetime import timedelta

try:
    from influxdb_client import InfluxDBClient, BucketRetentionRules
except ImportError:
    print("ERROR: influxdb-client required. pip install influxdb-client")
    sys.exit(1)

# ── Config ──────────────────────────────────────────────────────────────────
INFLUX_URL   = os.getenv("INFLUX_URL",   "http://127.0.0.1:8086")
INFLUX_TOKEN = os.getenv("INFLUX_TOKEN", "my-super-secret-token")
INFLUX_ORG   = os.getenv("INFLUX_ORG",   "enviroguard")

BUCKETS = {
    # Bucket Name              → Retention (0 = infinite)
    "raw_telemetry":            timedelta(hours=24),     # Auto-expire raw after 24h
    "datacenter_environment":   timedelta(days=365),     # 1 year enriched data
    "datacenter_alerts":        timedelta(days=90),      # Alert history
}


def main():
    client = InfluxDBClient(url=INFLUX_URL, token=INFLUX_TOKEN, org=INFLUX_ORG)
    buckets_api = client.buckets_api()
    orgs_api    = client.organizations_api()

    # Resolve org ID
    orgs = orgs_api.find_organizations(org=INFLUX_ORG)
    if not orgs:
        print(f"ERROR: Organization '{INFLUX_ORG}' not found in InfluxDB.")
        print("Create it first:  influx org create -n enviroguard")
        sys.exit(1)

    org_id = orgs[0].id
    print(f"Organization: {INFLUX_ORG} (id={org_id})")
    print("=" * 60)

    for bucket_name, retention in BUCKETS.items():
        existing = buckets_api.find_bucket_by_name(bucket_name)
        retention_secs = int(retention.total_seconds())

        if existing:
            print(f"  ✓  Bucket '{bucket_name}' already exists (id={existing.id})")
        else:
            retention_rules = BucketRetentionRules(
                type="expire",
                every_seconds=retention_secs,
            )
            bucket = buckets_api.create_bucket(
                bucket_name=bucket_name,
                retention_rules=retention_rules,
                org_id=org_id,
            )
            hrs = retention_secs // 3600
            print(f"  ✚  Created bucket '{bucket_name}' "
                  f"(retention={hrs}h, id={bucket.id})")

    print()
    print("=" * 60)
    print("InfluxDB Schema Summary")
    print("=" * 60)
    print()
    print("Bucket: raw_telemetry  (24h retention)")
    print("  └─ Written by: Telegraf SNMP collector")
    print("  └─ Measurements: temperature, humidity, pdu_power")
    print("  └─ Purpose: Short-lived buffer for raw SNMP data")
    print()
    print("Bucket: datacenter_environment  (365d retention)")
    print("  └─ Written by: middleware.py (enriched + aggregated)")
    print("  └─ Measurements:")
    print("       env_temperature")
    print("         Tags:   sensor_id, device_type, coord_x, coord_y,")
    print("                 rack_elevation, zone, aisle, row, rack_number,")
    print("                 svg_element_id")
    print("         Fields: temperature_c (float)")
    print()
    print("       env_humidity")
    print("         Tags:   (same as above)")
    print("         Fields: humidity_rh (float)")
    print()
    print("       pdu_power")
    print("         Tags:   (same as above)")
    print("         Fields: power_w (float), current_a (float),")
    print("                 voltage_v (float), energy_kwh (float)")
    print()
    print("  └─ Anti-Cardinality Rules:")
    print("       ● Tags are BOUNDED SETS (max ~200 unique sensor_ids)")
    print("       ● coord_x, coord_y are strings (spatial lookup, not floats)")
    print("       ● Fluctuating numeric values ALWAYS go in Fields, never Tags")
    print()
    print("Bucket: datacenter_alerts  (90d retention)")
    print("  └─ Written by: Grafana alerting or middleware extension")
    print("  └─ Purpose: Historical alert records for audit")
    print()

    client.close()
    print("Done. InfluxDB is ready for VM-TRAPPER pipeline.")


if __name__ == "__main__":
    main()
