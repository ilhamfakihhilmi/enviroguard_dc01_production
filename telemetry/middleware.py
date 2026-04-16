#!/usr/bin/env python3
"""
VM-TRAPPER  ·  Middleware Bridge  (v2.0 — ASHRAE Validated)
===========================================================
Purpose : Receive raw SNMP telemetry from InfluxDB "raw_telemetry" bucket,
          clean anomalies, inject spatial coordinates from lookup.csv,
          compute Dew Point (Magnus-Tetens), evaluate ASHRAE TC 9.9 Class A1
          thresholds, perform 5-min rolling aggregation, and write enriched
          + alert-tagged data to InfluxDB "datacenter_environment" bucket.

Pipeline:  Telegraf -> raw_telemetry (InfluxDB) -> THIS SCRIPT -> datacenter_environment (InfluxDB)

Standards: ASHRAE TC 9.9 5th Edition (2021), SNI 8799:2019, TIA-942-C
Author :   EnviroGuard / VM-Trapper Team
"""

import os
import sys
import csv
import time
import logging
import signal
import statistics
import math
from datetime import datetime, timezone
from collections import defaultdict
from typing import Dict, List, Optional, Tuple

# ─── Third-party ────────────────────────────────────────────────────────────
try:
    from influxdb_client import InfluxDBClient, Point, WritePrecision
    from influxdb_client.client.write_api import SYNCHRONOUS
except ImportError:
    print("ERROR: influxdb-client is required.  pip install influxdb-client")
    sys.exit(1)

# ─── Configuration via Environment Variables ────────────────────────────────
INFLUX_URL    = os.getenv("INFLUX_URL",    "http://127.0.0.1:8086")
INFLUX_TOKEN  = os.getenv("INFLUX_TOKEN",  "my-super-secret-token")
INFLUX_ORG    = os.getenv("INFLUX_ORG",    "enviroguard")
RAW_BUCKET    = os.getenv("RAW_BUCKET",    "raw_telemetry")
ENRICHED_BUCKET = os.getenv("ENRICHED_BUCKET", "datacenter_environment")

LOOKUP_CSV    = os.getenv("LOOKUP_CSV",    os.path.join(os.path.dirname(__file__), "lookup.csv"))
POLL_INTERVAL = int(os.getenv("POLL_INTERVAL_SEC", "30"))       # How often to pull raw
AGG_WINDOW    = int(os.getenv("AGG_WINDOW_SEC",    "300"))      # 5-minute aggregation

# ─── Logging ────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  [%(levelname)s]  %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%S",
)
log = logging.getLogger("vmtrapper.middleware")

# ─── Graceful Shutdown ──────────────────────────────────────────────────────
_running = True

def _shutdown(signum, frame):
    global _running
    log.info("Received signal %s — shutting down gracefully …", signum)
    _running = False

signal.signal(signal.SIGINT,  _shutdown)
signal.signal(signal.SIGTERM, _shutdown)


# =============================================================================
# 1.  SPATIAL LOOKUP  –  Load CSV once, build in-memory dict
# =============================================================================
class SpatialLookup:
    """
    Reads lookup.csv and provides O(1) coordinate injection by sensor_id.
    Schema:  sensor_id → {coord_x, coord_y, rack_elevation, zone, aisle,
                          row, rack_number, svg_element_id}
    """

    def __init__(self, csv_path: str):
        self._table: Dict[str, dict] = {}
        self._load(csv_path)

    def _load(self, path: str):
        if not os.path.isfile(path):
            log.error("Lookup CSV not found: %s", path)
            sys.exit(1)

        with open(path, newline="", encoding="utf-8") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                sid = row.get("sensor_id", "").strip()
                if not sid:
                    continue
                self._table[sid] = {
                    "sensor_name":    row.get("sensor_name", sid),
                    "device_type":    row.get("device_type", "unknown"),
                    "coord_x":        row.get("coord_x", "0"),
                    "coord_y":        row.get("coord_y", "0"),
                    "rack_elevation": row.get("rack_elevation", "unknown"),
                    "zone":           row.get("zone", "ZONE-X"),
                    "aisle":          row.get("aisle", "unknown"),
                    "row":            row.get("row", "X"),
                    "rack_number":    row.get("rack_number", "00"),
                    "svg_element_id": row.get("svg_element_id", sid),
                }

        log.info("Spatial lookup loaded: %d sensors from %s", len(self._table), path)

    def enrich(self, sensor_id: str) -> Optional[dict]:
        """Return spatial metadata dict or None if sensor_id is unknown."""
        return self._table.get(sensor_id)

    @property
    def all_sensor_ids(self) -> List[str]:
        return list(self._table.keys())


# =============================================================================
# 2.  DATA CLEANING  –  Drop nulls, zeros, and physically impossible values
# =============================================================================
class DataCleaner:
    """
    Validates raw field values before they enter the enrichment pipeline.

    Rules
    -----
    - temperature_c : must be in [-40, 80].  Null / 0 exact → DROP.
    - humidity_rh   : must be in [0, 100].   Null / 0 exact → DROP.
    - power_w       : must be >= 0.          Null → DROP.  0 allowed (idle).
    - current_a     : must be >= 0.          Null → DROP.
    - voltage_v     : must be in [0, 500].   Null → DROP.
    - energy_kwh    : must be >= 0.          Null → DROP.
    """

    # (min, max, reject_exact_zero)
    RULES = {
        "temperature_c": (-40.0, 80.0, True),
        "humidity_rh":   (0.0, 100.0,  True),
        "power_w":       (0.0, 1e7,    False),   # 0 W is valid (idle rack)
        "current_a":     (0.0, 2000.0, False),
        "voltage_v":     (0.0, 500.0,  False),
        "energy_kwh":    (0.0, 1e9,    False),
        "airflow_pct":   (0.0, 100.0,  False),   # 0% valid (failure state)
    }

    @classmethod
    def validate(cls, field_name: str, value) -> Optional[float]:
        """Return cleaned float or None to signal a DROP."""
        if value is None:
            return None
        try:
            v = float(value)
        except (ValueError, TypeError):
            return None

        rule = cls.RULES.get(field_name)
        if rule is None:
            return v                          # unknown field → pass through

        lo, hi, reject_zero = rule
        if reject_zero and v == 0.0:
            return None
        if v < lo or v > hi:
            return None
        return v

    @classmethod
    def clean_record(cls, fields: dict) -> dict:
        """
        Accepts a dict of {field_name: raw_value}, returns a dict with only
        validated fields.  Entirely-empty result means the record is garbage.
        """
        cleaned = {}
        for k, v in fields.items():
            ok = cls.validate(k, v)
            if ok is not None:
                cleaned[k] = ok
        return cleaned


# =============================================================================
# 2b. DEW POINT CALCULATOR  –  Magnus-Tetens (August-Roche-Magnus)
# =============================================================================
class DewPointCalculator:
    """
    Calculate dew point from dry-bulb temperature and relative humidity
    using the Magnus-Tetens approximation.

    Accuracy: +/-0.4C for T in [-45C, 60C] (+/-0.1C in DC operating range).
    References:
        - Alduchov & Eskridge (1996), J. Appl. Meteorology
        - ASHRAE TC 9.9 recommends dew-point monitoring for humidity control
    """

    # Magnus coefficients (standard atmosphere)
    A = 17.27
    B = 237.7  # degC

    @classmethod
    def calculate(cls, temp_c: float, rh_pct: float) -> Optional[float]:
        """
        Return dew point in degC, or None if inputs are invalid.

        Parameters
        ----------
        temp_c : dry-bulb temperature (degC)
        rh_pct : relative humidity (%, 0-100)
        """
        if rh_pct <= 0 or rh_pct > 100 or temp_c < -45 or temp_c > 60:
            return None
        try:
            alpha = ((cls.A * temp_c) / (cls.B + temp_c)) + math.log(rh_pct / 100.0)
            dp = (cls.B * alpha) / (cls.A - alpha)
            return round(dp, 1)
        except (ValueError, ZeroDivisionError):
            return None


# =============================================================================
# 2c. ASHRAE THRESHOLD ENGINE  –  Validated TC 9.9 5th Ed. (2021)
# =============================================================================
class ASHRAEThresholdEngine:
    """
    Evaluate environmental conditions against ASHRAE TC 9.9 Class A1 envelopes.
    Adjusted for tropical climate (Indonesia / SNI 8799:2019 context).

    Escalation Levels (priority order):
        EMERGENCY > CRITICAL > WARNING > SUB_OPTIMAL > ACCEPTABLE > OPTIMAL

    Validated thresholds (see threshold_validation.md):
        - EMERGENCY temp corrected from 40C to 35C (A1 max allowable = 32C)
        - Dew Point limits from ASHRAE: recommended 5.5-15C, allowable max 17C
        - Magnus-Tetens formula validated +/-0.1C in DC range
    """

    # -- Threshold Constants --------------------------------------------------
    # Temperature (degC)
    TEMP_OPTIMAL_LO       = 20.0    # Sweet spot lower (Indonesia PUE-optimal)
    TEMP_OPTIMAL_HI       = 24.0    # Sweet spot upper
    TEMP_RECOMMENDED_HI   = 27.0    # ASHRAE recommended upper
    TEMP_ALLOWABLE_HI     = 32.0    # ASHRAE A1 allowable upper (hard limit)
    TEMP_EMERGENCY        = 35.0    # Corrected: was 40C, now 35C
    TEMP_OVERCOOL         = 20.0    # Below = over-cooled (PUE waste)

    # Dew Point (degC) - Magnus-Tetens derived
    DP_OPTIMAL_LO         =  5.5    # Below = ESD risk
    DP_OPTIMAL_HI         = 15.0    # ASHRAE recommended upper
    DP_ALLOWABLE_HI       = 17.0    # ASHRAE A1 hard limit (condensation!)
    DP_EMERGENCY          = 21.0    # Active condensation

    # Relative Humidity (%)
    RH_LOW_WARN           = 20.0    # ESD risk
    RH_HIGH_WARN          = 70.0    # Approaching allowable
    RH_HIGH_CRIT          = 80.0    # ASHRAE A1 allowable max

    # PDU Load (%)
    PDU_WARN              = 80.0
    PDU_CRIT              = 90.0
    PDU_EMERGENCY         = 95.0

    # Airflow (%) - no ASHRAE standard, operational proxy
    AIR_WARN              = 40.0    # Reduced circulation
    AIR_CRIT              = 20.0    # Severe hotspot risk
    AIR_EMERGENCY         =  0.0    # Total failure

    @classmethod
    def evaluate(cls, temp_c=None, humidity_rh=None,
                 dew_point_c=None, airflow_pct=None,
                 pdu_load_pct=None) -> dict:
        """
        Evaluate all available parameters and return the highest-severity alert.

        Returns dict with keys:
            level   : str  - EMERGENCY|CRITICAL|WARNING|SUB_OPTIMAL|ACCEPTABLE|OPTIMAL
            trigger : str  - Human-readable reason
            action  : str  - Recommended NOC response
        """
        # -- 1. EMERGENCY -----------------------------------------------------
        if temp_c is not None and temp_c >= cls.TEMP_EMERGENCY:
            return cls._r("EMERGENCY",
                f"Suhu ekstrem ({temp_c}C >= {cls.TEMP_EMERGENCY}C)",
                "Protokol Shutdown Darurat! Matikan server non-esensial.")

        if airflow_pct is not None and airflow_pct <= cls.AIR_EMERGENCY:
            return cls._r("EMERGENCY",
                "Kegagalan Total Airflow (0%)",
                "Nyalakan unit InRow RC Cadangan segera!")

        if dew_point_c is not None and dew_point_c >= cls.DP_EMERGENCY:
            return cls._r("EMERGENCY",
                f"Kondensasi aktif! DP {dew_point_c}C >= {cls.DP_EMERGENCY}C",
                "Matikan peralatan IT, keringkan ruangan segera!")

        if pdu_load_pct is not None and pdu_load_pct >= cls.PDU_EMERGENCY:
            return cls._r("EMERGENCY",
                f"PDU Overload Kritis ({pdu_load_pct}% >= {cls.PDU_EMERGENCY}%)",
                "Redistribusi beban atau shutdown non-esensial!")

        # -- 2. CRITICAL ------------------------------------------------------
        if temp_c is not None and temp_c >= cls.TEMP_ALLOWABLE_HI:
            return cls._r("CRITICAL",
                f"Suhu kritis ({temp_c}C >= {cls.TEMP_ALLOWABLE_HI}C) - di luar ASHRAE A1",
                "PagerDuty Page! Tindakan segera oleh NOC On-Call.")

        if dew_point_c is not None and dew_point_c > cls.DP_ALLOWABLE_HI:
            return cls._r("CRITICAL",
                f"DP Kritis ({dew_point_c}C > {cls.DP_ALLOWABLE_HI}C) - Risiko kondensasi!",
                "Periksa infiltrasi udara, seal ruangan, naikkan setpoint CRAC.")

        if pdu_load_pct is not None and pdu_load_pct >= cls.PDU_CRIT:
            return cls._r("CRITICAL",
                f"Beban PDU Overload ({pdu_load_pct}% >= {cls.PDU_CRIT}%)",
                "Redistribusi beban listrik segera.")

        if airflow_pct is not None and airflow_pct <= cls.AIR_CRIT:
            return cls._r("CRITICAL",
                f"Airflow sangat lemah ({airflow_pct}% <= {cls.AIR_CRIT}%) - Risiko Hotspot",
                "Periksa kipas InRow RC dan bukaan ubin lantai.")

        if humidity_rh is not None and humidity_rh >= cls.RH_HIGH_CRIT:
            return cls._r("CRITICAL",
                f"Kelembaban kritis ({humidity_rh}% >= {cls.RH_HIGH_CRIT}%)",
                "Aktifkan dehumidifier, periksa sumber kelembaban.")

        # -- 3. WARNING -------------------------------------------------------
        if temp_c is not None and temp_c > cls.TEMP_RECOMMENDED_HI:
            return cls._r("WARNING",
                f"Suhu hangat ({temp_c}C > {cls.TEMP_RECOMMENDED_HI}C)",
                "Kirim Notifikasi Slack. Periksa setpoint CRAC.")

        if humidity_rh is not None and humidity_rh < cls.RH_LOW_WARN:
            return cls._r("WARNING",
                f"Kelembaban rendah ({humidity_rh}% < {cls.RH_LOW_WARN}%) - Risiko ESD",
                "Periksa humidifier dan sirkulasi udara.")

        if humidity_rh is not None and humidity_rh > cls.RH_HIGH_WARN:
            return cls._r("WARNING",
                f"Kelembaban tinggi ({humidity_rh}% > {cls.RH_HIGH_WARN}%)",
                "Mendekati batas, periksa dehumidifier.")

        if airflow_pct is not None and airflow_pct < cls.AIR_WARN:
            return cls._r("WARNING",
                f"Airflow lemah ({airflow_pct}% < {cls.AIR_WARN}%) - Sirkulasi terhambat",
                "Periksa ubin lantai, blanking panel, dan kipas raised floor.")

        if dew_point_c is not None and dew_point_c < cls.DP_OPTIMAL_LO:
            return cls._r("WARNING",
                f"DP rendah ({dew_point_c}C < {cls.DP_OPTIMAL_LO}C) - Risiko ESD",
                "Naikkan kelembaban ruangan.")

        if dew_point_c is not None and dew_point_c > cls.DP_OPTIMAL_HI:
            return cls._r("WARNING",
                f"DP tinggi ({dew_point_c}C > {cls.DP_OPTIMAL_HI}C) - Mendekati kondensasi",
                "Periksa infiltrasi udara luar, turunkan setpoint CRAC.")

        if pdu_load_pct is not None and pdu_load_pct >= cls.PDU_WARN:
            return cls._r("WARNING",
                f"Beban PDU tinggi ({pdu_load_pct}% >= {cls.PDU_WARN}%)",
                "Pantau tren, siapkan redistribusi.")

        # -- 4. SUB-OPTIMAL (Over-Cooled) -------------------------------------
        if temp_c is not None and temp_c < cls.TEMP_OVERCOOL:
            return cls._r("SUB_OPTIMAL",
                f"Suhu terlalu dingin ({temp_c}C < {cls.TEMP_OVERCOOL}C)",
                "Kurangi beban pendingin - Pemborosan PUE.")

        # -- 5. ACCEPTABLE ----------------------------------------------------
        if temp_c is not None and temp_c > cls.TEMP_OPTIMAL_HI:
            return cls._r("ACCEPTABLE",
                f"Suhu zona transisi ({temp_c}C, 24-27C)",
                "Catat ke log, pantau tren suhu.")

        # -- 6. OPTIMAL -------------------------------------------------------
        return cls._r("OPTIMAL",
            "Semua parameter dalam batas ASHRAE A1 optimal",
            "Pemantauan normal. Kondisi lingkungan sempurna.")

    @staticmethod
    def _r(level, trigger, action):
        return {"level": level, "trigger": trigger, "action": action}


# =============================================================================
# 3.  AGGREGATION  –  5-min sliding-window average buffer
# =============================================================================
class AggregationBuffer:
    """
    Collects per-sensor field samples over a configurable window (default 300 s).
    On flush, emits the arithmetic mean for each field per sensor_id.
    """

    def __init__(self, window_seconds: int = 300):
        self._window     = window_seconds
        self._buffer     = defaultdict(lambda: defaultdict(list))
        self._last_flush = time.time()

    def ingest(self, sensor_id: str, fields: dict):
        """Push one sample into the buffer."""
        for k, v in fields.items():
            self._buffer[sensor_id][k].append(v)

    def should_flush(self) -> bool:
        return (time.time() - self._last_flush) >= self._window

    def flush(self) -> Dict[str, dict]:
        """
        Return {sensor_id: {field: mean_value}} and reset the buffer.
        """
        aggregated = {}
        for sid, fields in self._buffer.items():
            agg_fields = {}
            for fname, samples in fields.items():
                if samples:
                    agg_fields[fname] = round(statistics.mean(samples), 2)
            if agg_fields:
                aggregated[sid] = agg_fields

        # Reset
        self._buffer.clear()
        self._last_flush = time.time()
        log.info("Aggregation flushed: %d sensors, window=%ds", len(aggregated), self._window)
        return aggregated


# =============================================================================
# 4.  INFLUX LINE PROTOCOL WRITER
# =============================================================================
class InfluxWriter:
    """Writes enriched + aggregated data to the production InfluxDB bucket."""

    MEASUREMENT_MAP = {
        "temperature": "env_temperature",
        "humidity":    "env_humidity",
        "power":       "pdu_power",
    }

    def __init__(self, url: str, token: str, org: str, bucket: str):
        self._client = InfluxDBClient(url=url, token=token, org=org)
        self._write  = self._client.write_api(write_options=SYNCHRONOUS)
        self._bucket = bucket
        self._org    = org
        log.info("InfluxWriter ready → %s / bucket=%s", url, bucket)

    def write_enriched(self, sensor_id: str, spatial: dict, fields: dict):
        """
        Build an Influx Line Protocol point with anti-cardinality-explosion
        tag/field separation and write to the enriched bucket.

        Tags  (indexed): device_type, sensor_id, coord_x, coord_y,
                         rack_elevation, zone, aisle, row, rack_number
        Fields (values): temperature_c, humidity_rh, power_w, …
        """
        device_type = spatial.get("device_type", "unknown")
        measurement = self.MEASUREMENT_MAP.get(device_type, "sensor_data")

        p = Point(measurement)

        # ── Mandatory Tags (Anti-Cardinality: all are bounded sets) ──
        p.tag("sensor_id",       sensor_id)
        p.tag("device_type",     device_type)
        p.tag("coord_x",         spatial.get("coord_x", "0"))
        p.tag("coord_y",         spatial.get("coord_y", "0"))
        p.tag("rack_elevation",  spatial.get("rack_elevation", "unknown"))
        p.tag("zone",            spatial.get("zone", "ZONE-X"))
        p.tag("aisle",           spatial.get("aisle", "unknown"))
        p.tag("row",             spatial.get("row", "X"))
        p.tag("rack_number",     spatial.get("rack_number", "00"))
        p.tag("svg_element_id",  spatial.get("svg_element_id", sensor_id))

        # ── Fields (fluctuating numeric values — never indexed) ──────
        for fname, fval in fields.items():
            p.field(fname, fval)

        p.time(datetime.now(tz=timezone.utc), WritePrecision.S)

        self._write.write(bucket=self._bucket, org=self._org, record=p)

    def write_batch(self, enriched_records: List[Tuple[str, dict, dict]]):
        """Write a list of (sensor_id, spatial, fields) tuples."""
        points = []
        for sensor_id, spatial, fields in enriched_records:
            device_type = spatial.get("device_type", "unknown")
            measurement = self.MEASUREMENT_MAP.get(device_type, "sensor_data")

            p = Point(measurement)
            p.tag("sensor_id",       sensor_id)
            p.tag("device_type",     device_type)
            p.tag("coord_x",         spatial.get("coord_x", "0"))
            p.tag("coord_y",         spatial.get("coord_y", "0"))
            p.tag("rack_elevation",  spatial.get("rack_elevation", "unknown"))
            p.tag("zone",            spatial.get("zone", "ZONE-X"))
            p.tag("aisle",           spatial.get("aisle", "unknown"))
            p.tag("row",             spatial.get("row", "X"))
            p.tag("rack_number",     spatial.get("rack_number", "00"))
            p.tag("svg_element_id",  spatial.get("svg_element_id", sensor_id))

            for fname, fval in fields.items():
                p.field(fname, fval)

            p.time(datetime.now(tz=timezone.utc), WritePrecision.S)
            points.append(p)

        if points:
            self._write.write(bucket=self._bucket, org=self._org, record=points)
            log.info("Wrote %d enriched points to '%s'", len(points), self._bucket)

    def close(self):
        self._client.close()


# =============================================================================
# 5.  RAW DATA READER  –  Pull from Telegraf's raw_telemetry bucket
# =============================================================================
class RawDataReader:
    """Reads the latest raw SNMP data from the raw_telemetry InfluxDB bucket."""

    def __init__(self, url: str, token: str, org: str, bucket: str):
        self._client = InfluxDBClient(url=url, token=token, org=org)
        self._query  = self._client.query_api()
        self._bucket = bucket
        self._org    = org

    def fetch_latest(self, lookback_seconds: int = 60) -> List[dict]:
        """
        Query raw bucket for points written in the last `lookback_seconds`.
        Returns a list of dicts with keys: _measurement, sensor_name, _field, _value, pdu_ip
        """
        flux = f'''
        from(bucket: "{self._bucket}")
          |> range(start: -{lookback_seconds}s)
          |> filter(fn: (r) =>
               r._measurement == "temperature" or
               r._measurement == "humidity" or
               r._measurement == "pdu_power"
             )
          |> pivot(rowKey: ["_time"], columnKey: ["_field"], valueColumn: "_value")
        '''
        tables = self._query.query(flux, org=self._org)

        results = []
        for table in tables:
            for record in table.records:
                results.append(record.values)

        log.debug("Fetched %d raw records (lookback=%ds)", len(results), lookback_seconds)
        return results

    def close(self):
        self._client.close()


# =============================================================================
# 6.  LINE PROTOCOL FORMATTER  (for debugging / file output)
# =============================================================================
def to_line_protocol(measurement: str, tags: dict, fields: dict,
                     timestamp_ns: Optional[int] = None) -> str:
    """
    Format a single Influx Line Protocol string.

    Example output:
      env_temperature,sensor_id=TEMP-A01-INL,coord_x=120,coord_y=85 temperature_c=23.45 1712345678000000000
    """
    tag_str = ",".join(f"{k}={v}" for k, v in sorted(tags.items()) if v)
    field_str = ",".join(
        f'{k}={v}' if isinstance(v, (int, float)) else f'{k}="{v}"'
        for k, v in sorted(fields.items())
    )
    ts = timestamp_ns or int(time.time() * 1e9)
    return f"{measurement},{tag_str} {field_str} {ts}"


# =============================================================================
# 7.  SENSOR ID RESOLVER  –  Map raw SNMP row back to canonical sensor_id
# =============================================================================
class SensorIdResolver:
    """
    Telegraf SNMP tables produce rows with tags like `sensor_name` and `pdu_ip`.
    This class resolves those back to the canonical sensor_id used in lookup.csv.

    Strategy: build a reverse map from sensor_name → sensor_id at startup.
    """

    def __init__(self, lookup: SpatialLookup):
        self._by_name: Dict[str, str] = {}
        for sid in lookup.all_sensor_ids:
            meta = lookup.enrich(sid)
            if meta:
                name = meta.get("sensor_name", "").strip()
                if name:
                    self._by_name[name] = sid

        log.info("SensorIdResolver ready: %d name→id mappings", len(self._by_name))

    def resolve(self, sensor_name: str) -> Optional[str]:
        return self._by_name.get(sensor_name)


# =============================================================================
# 8.  MAIN LOOP  –  The "Bridge"
# =============================================================================
def main():
    log.info("=" * 70)
    log.info("  VM-TRAPPER  ·  Middleware Bridge  ·  Starting")
    log.info("=" * 70)
    log.info("  INFLUX_URL       = %s", INFLUX_URL)
    log.info("  RAW_BUCKET       = %s", RAW_BUCKET)
    log.info("  ENRICHED_BUCKET  = %s", ENRICHED_BUCKET)
    log.info("  LOOKUP_CSV       = %s", LOOKUP_CSV)
    log.info("  POLL_INTERVAL    = %d s", POLL_INTERVAL)
    log.info("  AGG_WINDOW       = %d s", AGG_WINDOW)
    log.info("=" * 70)

    # ── Initialise components ────────────────────────────────────────────
    lookup   = SpatialLookup(LOOKUP_CSV)
    resolver = SensorIdResolver(lookup)
    reader   = RawDataReader(INFLUX_URL, INFLUX_TOKEN, INFLUX_ORG, RAW_BUCKET)
    writer   = InfluxWriter(INFLUX_URL, INFLUX_TOKEN, INFLUX_ORG, ENRICHED_BUCKET)
    agg      = AggregationBuffer(window_seconds=AGG_WINDOW)

    stats = {"ingested": 0, "dropped": 0, "enriched": 0, "flushed": 0}

    # ── Event loop ───────────────────────────────────────────────────────
    while _running:
        try:
            raw_records = reader.fetch_latest(lookback_seconds=POLL_INTERVAL + 5)

            for rec in raw_records:
                stats["ingested"] += 1

                # --- Resolve sensor_id (Use IP Address Directly!) ---
                # Telegraf tags the IP as pdu_ip or pac_ip (if renamed). 
                # Or we can just use the provided agent_host if rename failed.
                sensor_id = rec.get("pdu_ip") or rec.get("agent_host") or rec.get("sensor_name")
                
                # Strip udp:// and :161 if it's the raw agent_host
                if sensor_id and sensor_id.startswith("udp://"):
                    sensor_id = sensor_id.replace("udp://", "").replace(":161", "")

                if not sensor_id or not lookup.enrich(sensor_id):
                    stats["dropped"] += 1
                    continue

                # --- Extract fields from the pivoted record ---
                raw_fields = {}
                for field_name in DataCleaner.RULES:
                    if field_name in rec:
                        raw_fields[field_name] = rec[field_name]

                # --- Clean ---
                clean_fields = DataCleaner.clean_record(raw_fields)
                if not clean_fields:
                    stats["dropped"] += 1
                    log.debug("DROP sensor=%s — all fields failed validation", sensor_id)
                    continue

                # --- Buffer for aggregation ---
                agg.ingest(sensor_id, clean_fields)
                stats["enriched"] += 1

            # ── Flush aggregation window if ready ────────────────────
            if agg.should_flush():
                aggregated = agg.flush()
                batch = []
                alert_counts = defaultdict(int)

                for sid, mean_fields in aggregated.items():
                    spatial = lookup.enrich(sid)
                    if spatial:
                        # ── Compute Dew Point (Magnus-Tetens) ────────
                        temp_val = mean_fields.get("temperature_c")
                        hum_val  = mean_fields.get("humidity_rh")
                        dp_val   = None
                        if temp_val is not None and hum_val is not None:
                            dp_val = DewPointCalculator.calculate(temp_val, hum_val)
                            if dp_val is not None:
                                mean_fields["dew_point_c"] = dp_val

                        # ── ASHRAE Threshold Evaluation ──────────────
                        alert = ASHRAEThresholdEngine.evaluate(
                            temp_c       = temp_val,
                            humidity_rh  = hum_val,
                            dew_point_c  = dp_val,
                            airflow_pct  = mean_fields.get("airflow_pct"),
                            pdu_load_pct = None,  # Per-rack PDU % TBD
                        )
                        mean_fields["alert_level"] = alert["level"]
                        alert_counts[alert["level"]] += 1

                        if alert["level"] in ("EMERGENCY", "CRITICAL"):
                            log.warning(
                                "ALERT  sensor=%s level=%s trigger=%s",
                                sid, alert["level"], alert["trigger"],
                            )

                        batch.append((sid, spatial, mean_fields))

                        # Debug: print line protocol to stdout
                        measurement_map = {
                            "temperature": "env_temperature",
                            "humidity":    "env_humidity",
                            "power":       "pdu_power",
                        }
                        dev_type = spatial.get("device_type", "unknown")
                        meas = measurement_map.get(dev_type, "sensor_data")
                        tags = {
                            "sensor_id":      sid,
                            "device_type":    dev_type,
                            "coord_x":        spatial["coord_x"],
                            "coord_y":        spatial["coord_y"],
                            "rack_elevation":  spatial["rack_elevation"],
                            "zone":           spatial["zone"],
                            "svg_element_id": spatial["svg_element_id"],
                        }
                        lp = to_line_protocol(meas, tags, mean_fields)
                        log.debug("LP: %s", lp)

                if batch:
                    writer.write_batch(batch)
                    stats["flushed"] += len(batch)

                alert_summary = "  ".join(
                    f"{lvl}={cnt}" for lvl, cnt in sorted(alert_counts.items())
                )
                log.info(
                    "STATS  ingested=%d  dropped=%d  enriched=%d  flushed=%d  | ALERTS: %s",
                    stats["ingested"], stats["dropped"],
                    stats["enriched"], stats["flushed"],
                    alert_summary or "none",
                )

        except Exception as exc:
            log.exception("Error in main loop: %s", exc)

        # ── Wait before next poll ────────────────────────────────────
        for _ in range(POLL_INTERVAL):
            if not _running:
                break
            time.sleep(1)

    # ── Cleanup ──────────────────────────────────────────────────────────
    log.info("Flushing remaining aggregation buffer …")
    aggregated = agg.flush()
    batch = []
    for sid, mean_fields in aggregated.items():
        spatial = lookup.enrich(sid)
        if spatial:
            batch.append((sid, spatial, mean_fields))
    if batch:
        writer.write_batch(batch)

    reader.close()
    writer.close()
    log.info("VM-TRAPPER Middleware stopped.")


if __name__ == "__main__":
    main()
