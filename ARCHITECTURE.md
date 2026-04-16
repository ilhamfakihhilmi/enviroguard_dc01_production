# EnviroGuard — Dokumen Arsitektur Sistem Lengkap
### Data Center Thermal Operations Platform & VM-Trapper Telemetry Pipeline
**Versi:** 3.0 · **Tanggal:** April 2026 · **Penyusun:** EnviroGuard Engineering
**Jaringan:** Out-of-Band (OOB) Management · **Subnet:** `192.168.3.0/24` · **Mode:** Private / Air-Gapped

---

## Daftar Isi
1. [Abstrak & Tujuan Strategis](#1-abstrak--tujuan-strategis)
2. [Arsitektur Sistem Menyeluruh](#2-arsitektur-sistem-menyeluruh)
3. [Topologi Jaringan & Keamanan](#3-topologi-jaringan--keamanan)
4. [Komponen Detail per Layer](#4-komponen-detail-per-layer)
5. [Skema Database (InfluxDB)](#5-skema-database-influxdb)
6. [Proses Bisnis End-to-End](#6-proses-bisnis-end-to-end)
7. [Detail Frontend SPA](#7-detail-frontend-spa)
8. [Deployment & Operasional](#8-deployment--operasional)
9. [Standar & Kepatuhan](#9-standar--kepatuhan)
10. [Roadmap & Rencana Pengembangan](#10-roadmap--rencana-pengembangan)

---

## 1. Abstrak & Tujuan Strategis

### 1.1 Latar Belakang
Schneider Electric Data Center Expert (DCE) memberlakukan **batas kuota sensor** per lisensi, yang membatasi jumlah titik monitoring yang dapat dipantau secara real-time. Untuk Data Center skala menengah–besar dengan puluhan rak, biaya lisensi bertambah signifikan.

### 1.2 Solusi: VM-Trapper + EnviroGuard
**EnviroGuard** adalah platform monitoring mandiri yang terdiri dari dua subsistem komplementer:

```
┌──────────────────────────────────────────────────────────────────┐
│                    ENVIROGUARD PLATFORM                         │
│                                                                  │
│  ┌────────────────────┐      ┌────────────────────────────────┐ │
│  │   FRONTEND SPA     │      │     VM-TRAPPER PIPELINE        │ │
│  │  (Digital Twin UI) │◄────►│  (Telemetry Backend Engine)    │ │
│  │                    │      │                                │ │
│  │  • Thermal Heatmap │      │  • SNMP Direct Polling         │ │
│  │  • 8 NOC Modules   │      │  • Data Cleaning & Enrichment  │ │
│  │  • Real-time SPA   │      │  • Spatial Coordinate Injection │ │
│  │  • DCE Simulation  │      │  • Time-Series Aggregation     │ │
│  └────────────────────┘      └────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
```

### 1.3 Keunggulan Bisnis
| Aspek | Schneider DCE | EnviroGuard VM-Trapper |
|---|---|---|
| Biaya Lisensi Sensor | ~$50/sensor/tahun | **$0** (SNMP langsung) |
| Sensor Limit | Tergantung tier lisensi | **Unlimited** |
| Visualisasi Spasial | Tersedia (berbayar) | **Digital Twin SVG** (custom) |
| Data Retention | 1 tahun (default) | **Konfigurabel** (24h – ∞) |
| Kemandirian Teknologi | Vendor lock-in | **Fully independent** |

---

## 2. Arsitektur Sistem Menyeluruh

### 2.1 Diagram Arsitektur 4-Layer (OOB Internal)

> **Catatan Penting:** Seluruh sistem berjalan pada jaringan Out-of-Band (OOB) Management `192.168.3.0/24`. Tidak ada koneksi ke internet publik, DNS publik, atau domain eksternal.

```mermaid
graph TB
    subgraph L1["LAYER 1: PHYSICAL INFRASTRUCTURE (OOB 192.168.3.0/24)"]
        direction LR
        PDU[Smart PDU<br/>APC AP8xxx<br/>192.168.3.43<br/>Direct OOB Connection]
        NETBOTZ[NetBotz 250<br/>Temp/Humidity<br/>192.168.3.44]
        CRAC[InRow RC/RD<br/>Cooling Units<br/>192.168.3.45]
        UPS[Symmetra PX<br/>UPS System<br/>192.168.3.46]
    end

    subgraph L2["LAYER 2: COLLECTION & PROCESSING"]
        direction LR
        TEL[Telegraf Agent<br/>SNMP Poller<br/>30s env / 60s power]
        MW[middleware.py<br/>Python 3.11<br/>Cleaner + Enricher<br/>+ 5-min Aggregator]
        LOOKUP[lookup.csv<br/>Spatial Metadata<br/>50 sensors × 11 cols]
    end

    subgraph L3["LAYER 3: STORAGE"]
        direction LR
        RAW[(InfluxDB v2<br/>raw_telemetry<br/>24h retention)]
        ENR[(InfluxDB v2<br/>datacenter_environment<br/>365d retention)]
        ALERT_DB[(InfluxDB v2<br/>datacenter_alerts<br/>90d retention)]
    end

    subgraph L4["LAYER 4: PRESENTATION (Internal OOB LAN)"]
        direction LR
        FRONTEND[EnviroGuard SPA<br/>HTML5 + Vanilla JS<br/>heatmap.js Engine<br/>8 NOC Modules]
        GRAFANA[Grafana OSS<br/>ACE.SVG Panel<br/>SVG Digital Twin<br/>Flux Queries]
        NGINX[Nginx<br/>Internal HTTPS :443<br/>Static File Server]
    end

    %% Physical → Collection (via OOB LAN)
    PDU -->|"Internal SNMP v2c/v3<br/>UDP 161<br/>OOB LAN 192.168.3.0/24"| TEL
    NETBOTZ -->|SNMP via OOB| TEL
    CRAC -->|SNMP via OOB| TEL
    UPS -->|SNMP via OOB| TEL

    %% Collection → Storage (localhost)
    TEL -->|"HTTP POST<br/>Line Protocol<br/>127.0.0.1:8086"| RAW
    RAW -->|"Flux Query<br/>30s poll"| MW
    LOOKUP -->|"O(1) Dict<br/>Lookup"| MW
    MW -->|"Enriched<br/>Line Protocol"| ENR

    %% Storage → Presentation (internal)
    ENR -->|"Flux Query"| GRAFANA
    NGINX -->|"Static Files"| FRONTEND
    NGINX -->|"Reverse Proxy<br/>:3000"| GRAFANA
    GRAFANA -.->|"Alert Rules"| ALERT_DB

    %% Styling
    style L1 fill:#1a1a2e,stroke:#e94560,stroke-width:2px,color:#fff
    style L2 fill:#16213e,stroke:#0f3460,stroke-width:2px,color:#fff
    style L3 fill:#0f3460,stroke:#533483,stroke-width:2px,color:#fff
    style L4 fill:#533483,stroke:#e94560,stroke-width:2px,color:#fff
```

### 2.2 Flow Data Terperinci

```
[Smart PDU]                [Telegraf]              [InfluxDB]           [middleware.py]         [InfluxDB]            [Grafana / Frontend]
    │                          │                       │                      │                      │                       │
    │  ◄── SNMP GETBULK ──►  │                       │                      │                      │                       │
    │  temp_c=245 (raw ×10)   │                       │                      │                      │                       │
    │  humidity=55             │                       │                      │                      │                       │
    │  power_w=4200            │                       │                      │                      │                       │
    │                          │                       │                      │                      │                       │
    │                          │── processors.scale ──►│                      │                      │                       │
    │                          │   temp_c=24.5         │                      │                      │                       │
    │                          │   ÷10 correction      │                      │                      │                       │
    │                          │                       │                      │                      │                       │
    │                          │                       │── raw_telemetry ───► │                      │                       │
    │                          │                       │   (24h retention)    │                      │                      │
    │                          │                       │                      │                      │                       │
    │                          │                       │                      │── FASE 1: READ ──►   │                       │
    │                          │                       │                      │   Flux query raw     │                       │
    │                          │                       │                      │                      │                       │
    │                          │                       │                      │── FASE 2: CLEAN      │                       │
    │                          │                       │                      │   Drop null/0/OOB    │                       │
    │                          │                       │                      │                      │                       │
    │                          │                       │                      │── FASE 3: ENRICH     │                       │
    │                          │                       │                      │   + coord_x=120      │                       │
    │                          │                       │                      │   + coord_y=85       │                       │
    │                          │                       │                      │   + zone=ZONE-A      │                       │
    │                          │                       │                      │   + svg_element_id   │                       │
    │                          │                       │                      │                      │                       │
    │                          │                       │                      │── FASE 4: AGGREGATE  │                       │
    │                          │                       │                      │   5-min mean buffer  │                       │
    │                          │                       │                      │                      │                       │
    │                          │                       │                      │── FASE 5: WRITE ────►│                       │
    │                          │                       │                      │                      │── datacenter_env ────►│
    │                          │                       │                      │                      │   365d retention      │
    │                          │                       │                      │                      │                       │
    │                          │                       │                      │                      │   Flux last()  ──────►│
    │                          │                       │                      │                      │   SVG color fill      │
    │                          │                       │                      │                      │   Thermal heatmap     │
```

---

## 3. Topologi Jaringan & Keamanan

> **Prinsip Desain:** Seluruh monitoring berjalan pada jaringan **Out-of-Band (OOB)** yang sepenuhnya terpisah dari lalu lintas data utama (In-Band). Tidak ada koneksi ke internet publik, DNS publik, atau domain eksternal. Jaringan OOB menggunakan subnet `192.168.3.0/24`.

### 3.1 Diagram Topologi OOB

```mermaid
graph TD
    subgraph OOB_NET["OOB MANAGEMENT NETWORK — 192.168.3.0/24 (Private / Air-Gapped)"]
        direction TB

        subgraph NOC_AREA["Administrator / NOC Screen"]
            NOC["NOC Operator Workstation<br/>Browser Chrome/Firefox<br/>IP: 192.168.3.100<br/>Internal HTTPS ke Dashboard VM"]
        end

        subgraph OOB_SWITCH["OOB Management Switch (Simplified)"]
            SW["Layer 2 Unmanaged/Managed Switch<br/>Central OOB Hub<br/>Menghubungkan seluruh perangkat OOB<br/>dalam segmen 192.168.3.0/24"]
        end

        subgraph DASHBOARD_VM["Dashboard Server VM — 192.168.3.10"]
            direction TB
            NGINX_INT["Nginx Web Server<br/>Internal HTTPS :443<br/>Static Files + Proxy :3000"]
            GRAFANA_SRV["Grafana Server<br/>Port :3000"]
            INFLUX_SRV["InfluxDB v2<br/>Port :8086 (localhost)"]
            TEL_SRV["Telegraf Agent<br/>SNMP Poller<br/>systemd service"]
            MW_SRV["middleware.py<br/>Data Bridge<br/>systemd service"]
            STATIC_FILES["/home/ubuntu/enviroguard/<br/>├── index.html<br/>├── css/styles.css<br/>├── js/app.js<br/>└── telemetry/<br/>    ├── telegraf.conf<br/>    ├── middleware.py<br/>    ├── lookup.csv<br/>    └── grafana_queries.flux"]
        end

        subgraph DCN_ASSETS["Data Center Network Assets (OOB Devices)"]
            direction LR
            PDU["Smart PDU<br/>APC AP8xxx<br/>IP: 192.168.3.43<br/>Direct OOB Connection<br/>via SNMP v2c/v3"]
            NETBOTZ_DEV["NetBotz 250<br/>IP: 192.168.3.44<br/>Temp/Humidity Pods"]
            CRAC_DEV["InRow RC/RD<br/>IP: 192.168.3.45<br/>Cooling Units"]
            UPS_DEV["Symmetra PX<br/>IP: 192.168.3.46<br/>UPS System"]
        end
    end

    %% NOC → Dashboard VM (Internal HTTPS via OOB LAN)
    NOC -->|"Internal HTTPS :443<br/>via OOB LAN"| SW
    SW -->|"LAN 192.168.3.x"| NGINX_INT

    %% Dashboard VM internal wiring
    NGINX_INT -->|"Static Files"| STATIC_FILES
    NGINX_INT -->|"Reverse Proxy :3000"| GRAFANA_SRV
    GRAFANA_SRV -->|"Flux Query<br/>localhost:8086"| INFLUX_SRV
    TEL_SRV -->|"HTTP Write<br/>localhost:8086"| INFLUX_SRV
    MW_SRV -->|"Read/Write<br/>localhost:8086"| INFLUX_SRV

    %% Telegraf → PDU (SNMP polling via OOB LAN)
    TEL_SRV -->|"Internal SNMP v2c/v3<br/>UDP :161<br/>via OOB LAN 192.168.3.0/24"| SW
    SW -->|"Direct OOB"| PDU
    SW -->|"Direct OOB"| NETBOTZ_DEV
    SW -->|"Direct OOB"| CRAC_DEV
    SW -->|"Direct OOB"| UPS_DEV

    style OOB_NET fill:#0d1117,stroke:#58a6ff,stroke-width:2px,color:#fff
    style NOC_AREA fill:#161b22,stroke:#8b949e,color:#fff
    style OOB_SWITCH fill:#1a1a2e,stroke:#f0883e,stroke-width:2px,color:#fff
    style DASHBOARD_VM fill:#0d1117,stroke:#58a6ff,color:#fff
    style DCN_ASSETS fill:#161b22,stroke:#f85149,stroke-width:2px,color:#fff
```

### 3.2 Aliran Data PDU (SNMP Polling Path)

```
  ┌────────────────────────────────────────────────────────────────────────────┐
  │          SNMP POLLING PATH (Fully Internal OOB LAN)                       │
  │                                                                            │
  │  Dashboard Server VM          OOB Management Switch       Smart PDU        │
  │  (192.168.3.10)               (Layer 2 Hub)               (192.168.3.43)   │
  │                                                                            │
  │  ┌──────────────┐             ┌──────────────┐            ┌─────────────┐  │
  │  │  Telegraf     │── SNMP ──► │   Switch     │── LAN ───► │  APC PDU    │  │
  │  │  Agent        │  v2c/v3    │   Port 3     │  Copper    │  SNMP Agent │  │
  │  │  (poller)     │  UDP:161   │              │  Cat6      │             │  │
  │  └──────────────┘             └──────────────┘            └─────────────┘  │
  │        │                                                                   │
  │        ▼                                                                   │
  │  ┌──────────────┐                                                          │
  │  │  InfluxDB     │  ← Line Protocol (localhost:8086)                       │
  │  │  raw_telemetry│                                                         │
  │  └──────────────┘                                                          │
  │        │                                                                   │
  │        ▼                                                                   │
  │  ┌──────────────┐             ┌──────────────┐                             │
  │  │ middleware.py │── Enriched─►│  InfluxDB    │                             │
  │  │ (bridge)      │  Points    │  dc_env      │                             │
  │  └──────────────┘             └──────────────┘                             │
  │                                      │                                     │
  │                                      ▼                                     │
  │                               ┌──────────────┐     ┌──────────────┐        │
  │                               │  Grafana      │────►│  NOC Screen  │        │
  │                               │  ACE.SVG      │     │  192.168.3.100│       │
  │                               └──────────────┘     └──────────────┘        │
  └────────────────────────────────────────────────────────────────────────────┘
```

### 3.3 Matriks Keamanan Port (Internal OOB)

| Source | Destination | Port | Protocol | Direction | Keterangan |
|---|---|---|---|---|---|
| NOC Screen (192.168.3.100) | Nginx (192.168.3.10) | 443/tcp | **Internal HTTPS** | OOB LAN | Self-signed atau internal CA cert |
| Nginx (192.168.3.10) | Grafana (localhost) | 3000/tcp | **Internal HTTP** | Loopback | Reverse proxy |
| Telegraf (192.168.3.10) | Smart PDU (192.168.3.43) | 161/udp | **Internal SNMP v2c/v3** | OOB LAN | Direct OOB polling |
| Telegraf (192.168.3.10) | NetBotz (192.168.3.44) | 161/udp | **Internal SNMP v2c/v3** | OOB LAN | Direct OOB polling |
| Telegraf (192.168.3.10) | CRAC (192.168.3.45) | 161/udp | **Internal SNMP v2c/v3** | OOB LAN | Direct OOB polling |
| Telegraf | InfluxDB | 8086/tcp | **Internal HTTP** | Loopback | Line protocol write |
| middleware.py | InfluxDB | 8086/tcp | **Internal HTTP** | Loopback | Flux read + write |
| Grafana | InfluxDB | 8086/tcp | **Internal HTTP** | Loopback | Flux query |

> **Catatan:** Tidak ada port yang terbuka ke internet publik. Seluruh komunikasi berjalan di dalam subnet `192.168.3.0/24` atau `127.0.0.1` (loopback).

### 3.4 Segregasi Jaringan (OOB vs In-Band)

```
┌──────────────────────────────────────────────────────────────────────┐
│                 NETWORK SEGREGATION                                  │
│                                                                      │
│  ┌─────────────────────────────────────────────────────────────────┐ │
│  │               OOB MANAGEMENT NETWORK (192.168.3.0/24)           │ │
│  │                                                                 │ │
│  │  ┌─────────────────┐     ┌───────────────────────────────────┐ │ │
│  │  │  NOC Screen      │     │  Dashboard Server VM              │ │ │
│  │  │  192.168.3.100   │     │  192.168.3.10                     │ │ │
│  │  │  Browser only    │     │  Nginx + Grafana + InfluxDB       │ │ │
│  │  └────────┬────────┘     │  + Telegraf + middleware.py        │ │ │
│  │           │               └──────────────┬────────────────────┘ │ │
│  │           │                              │                      │ │
│  │           └────── OOB Switch ────────────┘                      │ │
│  │                      │                                          │ │
│  │           ┌──────────┴──────────┐                               │ │
│  │           │                     │                               │ │
│  │  ┌────────┴───────┐  ┌─────────┴──────┐                        │ │
│  │  │ Smart PDU      │  │ NetBotz/CRAC   │                        │ │
│  │  │ 192.168.3.43   │  │ 192.168.3.44-46│                        │ │
│  │  │ SNMP only      │  │ SNMP only      │                        │ │
│  │  └────────────────┘  └────────────────┘                        │ │
│  └─────────────────────────────────────────────────────────────────┘ │
│                                                                      │
│  ┌─────────────────────────────────────────────────────────────────┐ │
│  │               IN-BAND DATA NETWORK (Terpisah)                   │ │
│  │               (Tidak digambarkan — bukan bagian EnviroGuard)     │ │
│  │                                                                 │ │
│  │  Core Switch, Nexus, ToR, Server Data Traffic                   │ │
│  │  → Sepenuhnya terpisah dari jaringan OOB                        │ │
│  └─────────────────────────────────────────────────────────────────┘ │
│                                                                      │
│  Prinsip: OOB Network TIDAK PERNAH menyentuh In-Band Data Network.  │
│  Smart PDU terhubung langsung ke OOB Switch, bukan melalui Core.     │
└──────────────────────────────────────────────────────────────────────┘
```

### 3.5 Legend Protokol

| Simbol | Protokol | Keterangan |
|---|---|---|
| 🔒 | **Internal HTTPS (Port 443)** | NOC Screen ke Nginx — self-signed cert, internal LAN |
| 📡 | **Internal SNMP v2c/v3** | Telegraf ke PDU/NetBotz/CRAC — UDP 161, OOB LAN only |
| 🔌 | **Internal HTTP (API)** | Nginx↔Grafana (:3000), semua service↔InfluxDB (:8086) |
| 💾 | **Internal InfluxDB (TSDB)** | Time-series write/read — localhost:8086 only |

---

## 4. Komponen Detail per Layer

### 4.1 Layer 1 — Physical Infrastructure

| Perangkat | Model | IP (OOB) | Fungsi | SNMP OID Base | Interval Poll |
|---|---|---|---|---|---|
| Smart PDU | APC AP8xxx / PM5xxx | `192.168.3.43` | Power monitoring per outlet, phase current/voltage | `1.3.6.1.4.1.318.1.1.26` | 60s |
| NetBotz (×3) | APC NetBotz 250 | `192.168.3.44` | Temperature & humidity sensors | `1.3.6.1.4.1.318.1.1.10` | 30s |
| InRow RC (×4) | Schneider ACRC | `192.168.3.45` | CRAC cooling unit status | `1.3.6.1.4.1.318.1.1.27` | 30s |
| UPS | Symmetra PX | `192.168.3.46` | Total facility power | `1.3.6.1.4.1.318.1.1.1` | 60s |

### 4.2 Layer 2 — Collection & Processing

#### 4.2.1 Telegraf (SNMP Collector)
- **Config:** `telemetry/telegraf.conf`
- **Strategi Anti-Storm:**
  - `flush_jitter = "3s"` — Jitter ±3 detik decorrelate burst
  - `max_repetitions = 10` — GETBULK window per device
  - Env sensors: 30s interval, Power meters: 60s interval (terpisah)
- **Preprocessing:**
  - `processors.scale` — Konversi raw ×10 → unit aktual
  - `processors.rename` — `agent_host` → `pdu_ip`

#### 4.2.2 Python Middleware (The Bridge)
- **Script:** `telemetry/middleware.py`
- **5 Class Utama:**

| Class | Tanggung Jawab | Kompleksitas |
|---|---|---|
| `SpatialLookup` | Load CSV, provide O(1) coordinate injection by sensor_id | O(1) lookup |
| `DataCleaner` | Validate range, reject null/zero/out-of-bounds | 6 rule types |
| `AggregationBuffer` | Collect samples, flush 5-min arithmetic mean | Sliding window |
| `InfluxWriter` | Build Line Protocol points with tag/field separation | Batch write |
| `SensorIdResolver` | Map raw `sensor_name` → canonical `sensor_id` | Reverse index |

#### 4.2.3 Alur Data Cleaning

```mermaid
flowchart TD
    RAW[Raw Sensor Value] --> CHECK_NULL{Value == null?}
    CHECK_NULL -->|Yes| DROP[🚫 DROP Record]
    CHECK_NULL -->|No| CHECK_TYPE{Parseable to float?}
    CHECK_TYPE -->|No| DROP
    CHECK_TYPE -->|Yes| CHECK_ZERO{Exact 0.0?<br/>AND field is temp/hum?}
    CHECK_ZERO -->|Yes: sensor offline| DROP
    CHECK_ZERO -->|No| CHECK_RANGE{Within physics range?<br/>temp: -40..80°C<br/>hum: 0..100%<br/>power: 0..10MW}
    CHECK_RANGE -->|Out of bounds| DROP
    CHECK_RANGE -->|Valid| PASS[✅ PASS to Aggregation Buffer]
```

### 4.3 Layer 3 — Storage (InfluxDB v2)

#### Bucket Architecture
```
┌─────────────────────────────────────────────────────────┐
│                  InfluxDB v2 Instance                    │
│  Organization: "enviroguard"                             │
│                                                          │
│  ┌──────────────────────┐                               │
│  │ raw_telemetry        │  Written by: Telegraf         │
│  │ Retention: 24h       │  Purpose: Short-lived buffer  │
│  │ Granularity: 30s     │  for debugging & reprocessing │
│  └──────────────────────┘                               │
│                                                          │
│  ┌──────────────────────┐                               │
│  │ datacenter_environment│  Written by: middleware.py    │
│  │ Retention: 365d      │  Purpose: Enriched production │
│  │ Granularity: 5min    │  data with spatial coordinates│
│  └──────────────────────┘                               │
│                                                          │
│  ┌──────────────────────┐                               │
│  │ datacenter_alerts    │  Written by: Grafana alerts   │
│  │ Retention: 90d       │  Purpose: Alarm audit trail   │
│  └──────────────────────┘                               │
└─────────────────────────────────────────────────────────┘
```

### 4.4 Layer 4 — Presentation

#### 4.4.1 EnviroGuard Frontend SPA
- **File Utama:** `index.html`, `css/styles.css`, `js/app.js`
- **Engine:** heatmap.js untuk radiasi gradien suhu di atas canvas HTML5
- **8 Modul NOC:** (lihat Bagian 7)

#### 4.4.2 Grafana Digital Twin
- **Panel:** ACE.SVG — memetakan data sensor ke elemen SVG floor plan
- **Binding:** XML `id` attribute pada SVG **HARUS** identik dengan `svg_element_id` di InfluxDB
- **Color Thresholds:** ASHRAE TC 9.9 compliant

---

## 5. Skema Database (InfluxDB)

### 5.1 Anti-Cardinality Explosion Design

```
                    ANTI-CARDINALITY RULES
    ═══════════════════════════════════════════════════

    TAGS (Indexed — Bounded Sets):
    ┌───────────────────┬──────────────────────────────┐
    │ Tag Key           │ Max Cardinality               │
    ├───────────────────┼──────────────────────────────┤
    │ sensor_id         │ ~200 (fixed inventory)        │
    │ device_type       │ 3 (temperature, humidity,     │
    │                   │    power)                     │
    │ coord_x           │ ~20 (string, not float!)     │
    │ coord_y           │ ~20 (string, not float!)     │
    │ rack_elevation    │ 5 (top, middle, bottom,       │
    │                   │    pdu_a, pdu_b)              │
    │ zone              │ 2-6 (ZONE-A, ZONE-B, …)      │
    │ aisle             │ 2 (hot, cold)                 │
    │ row               │ 4 (A, B, C, D)                │
    │ rack_number       │ 10 (01-10)                    │
    │ svg_element_id    │ ~200 (matches sensor_id)     │
    └───────────────────┴──────────────────────────────┘

    Total Max Series: ~200 sensors × 3 measurements = ~600
    Status: ✅ SAFE (InfluxDB comfortable < 1M series)

    FIELDS (Fluctuating — Never Indexed):
    ┌───────────────────┬──────────┬───────────────────┐
    │ Field Key         │ Type     │ Valid Range        │
    ├───────────────────┼──────────┼───────────────────┤
    │ temperature_c     │ float    │ -40.0 … 80.0 °C   │
    │ humidity_rh       │ float    │ 0.0 … 100.0 %RH   │
    │ power_w           │ float    │ 0.0 … 10,000,000 W│
    │ current_a         │ float    │ 0.0 … 2,000 A     │
    │ voltage_v         │ float    │ 0.0 … 500 V       │
    │ energy_kwh        │ float    │ 0.0 … ∞ kWh       │
    └───────────────────┴──────────┴───────────────────┘
```

### 5.2 Measurement Detail

| Measurement | Bucket | Tags | Fields | Sumber |
|---|---|---|---|---|
| `temperature` | `raw_telemetry` | pdu_ip, sensor_name, device_type | temperature_c | Telegraf |
| `humidity` | `raw_telemetry` | pdu_ip, sensor_name, device_type | humidity_rh | Telegraf |
| `pdu_power` | `raw_telemetry` | pdu_ip, device_type | power_w, current_a, voltage_v, energy_kwh | Telegraf |
| `env_temperature` | `datacenter_environment` | sensor_id, device_type, coord_x, coord_y, rack_elevation, zone, aisle, row, rack_number, svg_element_id | temperature_c | middleware.py |
| `env_humidity` | `datacenter_environment` | *(same)* | humidity_rh | middleware.py |
| `pdu_power` | `datacenter_environment` | *(same)* | power_w, current_a, voltage_v, energy_kwh | middleware.py |

### 5.3 Contoh Line Protocol Output

```
# Raw (dari Telegraf via OOB LAN):
temperature,pdu_ip=192.168.3.43,sensor_name=Row-A\ Rack-01\ Inlet,device_type=pdu temperature_c=24.5 1712345600000000000

# Enriched (dari middleware.py):
env_temperature,sensor_id=TEMP-A01-INL,device_type=temperature,coord_x=120,coord_y=85,rack_elevation=bottom,zone=ZONE-A,aisle=cold,row=A,rack_number=01,svg_element_id=sensor_a01_inlet temperature_c=24.38 1712345900000000000
```

---

## 6. Proses Bisnis End-to-End

### 6.1 Diagram Proses Utama

```mermaid
flowchart TD
    START([Cycle Start<br/>Every 30s]) --> POLL[Telegraf polls<br/>ALL Smart PDUs<br/>via SNMP v2c]

    POLL --> RAW_WRITE[Write raw metrics<br/>to raw_telemetry<br/>InfluxDB bucket]

    RAW_WRITE --> MW_READ[middleware.py<br/>reads raw data<br/>via Flux query]

    MW_READ --> CLEAN{Data Cleaning<br/>Phase}

    CLEAN -->|null values| DROP1[🚫 DROP<br/>Log: sensor offline]
    CLEAN -->|zero temperature| DROP2[🚫 DROP<br/>Log: probe disconnected]
    CLEAN -->|out of range| DROP3[🚫 DROP<br/>Log: physics violation]
    CLEAN -->|"Valid ✅"| SPATIAL[Spatial Injection<br/>Join with lookup.csv]

    SPATIAL --> INJECT["Inject metadata:<br/>• coord_x, coord_y<br/>• zone, aisle<br/>• rack_number<br/>• svg_element_id"]

    INJECT --> BUFFER[Add to 5-min<br/>Aggregation Buffer]

    BUFFER --> CHECK{5 minutes<br/>elapsed?}
    CHECK -->|No| MW_READ
    CHECK -->|Yes| AGG[Compute arithmetic<br/>mean per sensor]

    AGG --> WRITE_ENR[Write enriched points<br/>to datacenter_environment]

    WRITE_ENR --> GRAFANA[Grafana queries<br/>latest values]
    WRITE_ENR --> FRONTEND[Frontend SPA<br/>reads simulated data]

    GRAFANA --> THRESHOLD{Temperature<br/>Thresholding}

    THRESHOLD -->|"< 20°C"| BLUE["🔵 Cyan Blue<br/>Sub-Optimal / Over-Cooled"]
    THRESHOLD -->|"20-24°C"| GREEN["🟢 Green<br/>Optimal (ASHRAE A1)"]
    THRESHOLD -->|"24-28°C"| YELLOW["🟡 Yellow/Orange<br/>Transition Warning"]
    THRESHOLD -->|"≥ 28°C"| ORANGE["🟠 Orange<br/>WARNING"]
    THRESHOLD -->|"≥ 32°C"| RED["🔴 Dark Red<br/>CRITICAL ALARM"]

    RED --> ALERT_ACTION["Alert Actions:<br/>• PagerDuty page<br/>• Slack notification<br/>• SVG element red<br/>• NOC audio alarm"]

    BLUE --> RENDER[Render SVG<br/>Digital Twin<br/>Floor Plan]
    GREEN --> RENDER
    YELLOW --> RENDER
    ORANGE --> RENDER
    RED --> RENDER

    RENDER --> DISPLAY[NOC Operator<br/>views dashboard]
    DISPLAY --> END([Cycle Complete<br/>Wait 30s])
    END --> START
```

### 6.2 Matriks Eskalasi Alarm

| Level | Kondisi | Warna | Aksi |
|---|---|---|---|
| **OPTIMAL** | Temp 20-24°C, Humidity 40-60% | 🟢 Hijau | Normal monitoring |
| **ACCEPTABLE** | Temp 24-27°C | 🟡 Kuning muda | Log, pantau tren |
| **WARNING** | Temp 27-32°C, atau Humidity <20% / >70% | 🟡🟠 Oranye | Slack notif, cek airflow |
| **CRITICAL** | Temp ≥32°C, atau PDU Load ≥90% | 🔴 Merah | PagerDuty, immediate action |
| **EMERGENCY** | Temp ≥40°C | ⚫ Gelap | Emergency cooling protocol, possible shutdown |

### 6.3 SLA & Response Time

| Metrik | Target | Pengukuran |
|---|---|---|
| Data freshness | ≤ 35s dari PDU ke raw bucket | Telegraf flush interval |
| Enrichment latency | ≤ 5 min (aggregation window) | middleware.py cycle |
| Dashboard refresh | ≤ 1.5s (SPA) / 10s (Grafana) | Frontend interval |
| Alert time-to-notify | ≤ 2 min (Grafana alerting with `for: 2m`) | Alert rule config |
| Data retention (raw) | 24 jam | InfluxDB bucket policy |
| Data retention (enriched) | 365 hari | InfluxDB bucket policy |

---

## 7. Detail Frontend SPA

### 7.1 Module Architecture

```mermaid
graph TD
    subgraph SPA["EnviroGuard SPA (index.html)"]
        ROUTER["JavaScript Router<br/>switchView()"]
        
        TM[Thermal Map<br/>heatmap.js canvas<br/>40 rack grid<br/>Real-time gradient]
        
        ENV[Environmental<br/>Active Alarms table<br/>Sensor readings grid<br/>Inlet/Exhaust/Hum/Air]
        
        PWR[Power rPDU<br/>IT Load vs Capacity<br/>PDU A/B phase current<br/>Per-rack power table]
        
        COOL[Cooling Units<br/>InRow RC status<br/>Supply/Return temps<br/>Fan RPM, output kW]
        
        INV[Rack Inventory<br/>Asset list<br/>U-space utilization bar<br/>Peak power per rack]
        
        NET[Network Topology<br/>Core Switch status<br/>ToR health<br/>Uplink speed/errors]
        
        AUD[Audit Log<br/>Admin events table<br/>User/Action/IP/Time]
        
        SET[Settings<br/>DCE API config<br/>Alert thresholds<br/>Connection status]
    end

    ROUTER --> TM
    ROUTER --> ENV
    ROUTER --> PWR
    ROUTER --> COOL
    ROUTER --> INV
    ROUTER --> NET
    ROUTER --> AUD
    ROUTER --> SET
```

### 7.2 Teknologi Stack Frontend

| Komponen | Teknologi | Keterangan |
|---|---|---|
| Markup | HTML5 Semantic | Single file (`index.html`, 549 baris) |
| Styling | CSS3 Custom Properties | Dark theme, CSS Grid layout |
| Logic | Vanilla JavaScript ES6 | No framework, pure DOM manipulation |
| Heatmap | heatmap.js v2.0.0 (CDN) | Canvas-based thermal gradient |
| Fonts | Google Fonts | Barlow + IBM Plex Mono |
| Routing | Custom JS (class toggle) | `switchView()` — no page reload |
| Data | JavaScript simulation | `setInterval(updateData, 1500)` |

### 7.3 Data Simulation Model di Frontend

```javascript
// Setiap 1.5 detik, setiap rak diperbarui:
rack.tempInlet   += (Math.random() - 0.5) * 0.25;     // ±0.125°C drift
rack.tempExhaust += (Math.random() - 0.5) * 0.5;      // ±0.25°C drift
rack.power       += (Math.random() - 0.5) * 0.04;     // ±0.02 kW drift
rack.fanSpeed    += (Math.random() - 0.5) * 1.2;       // ±0.6% RPM drift

// Clamped to physical limits:
rack.tempExhaust = clamp(16, 54);
rack.fanSpeed    = clamp(20, 100);
rack.humidity    = clamp(30, 65);
```

---

## 8. Deployment & Operasional

### 8.1 Infrastruktur Produksi (OOB Internal)

| Resource | Spesifikasi |
|---|---|
| Server Type | On-Premise VM / Bare Metal |
| OS | Ubuntu 24.04 LTS |
| OOB IP Address | `192.168.3.10` |
| Akses Dashboard | `https://192.168.3.10` (Internal HTTPS, OOB LAN only) |
| SSL | Self-signed certificate atau Internal CA |
| Jaringan | OOB Management LAN `192.168.3.0/24` |
| Koneksi Internet | **TIDAK ADA** — Air-Gapped |
| Disk | 69 GB SSD |

> **Catatan:** Server dashboard TIDAK memiliki akses internet. Semua paket software di-install secara offline atau melalui jaringan internal terpisah saat commissioning.

### 8.2 IP Address Plan (OOB Subnet)

| IP Address | Perangkat | Fungsi |
|---|---|---|
| `192.168.3.1` | Gateway / Router OOB | Default gateway subnet |
| `192.168.3.10` | Dashboard Server VM | Nginx + Grafana + InfluxDB + Telegraf + middleware |
| `192.168.3.43` | Smart PDU (APC) | SNMP agent — power monitoring |
| `192.168.3.44` | NetBotz 250 | SNMP agent — temp/humidity |
| `192.168.3.45` | InRow RC/RD | SNMP agent — cooling status |
| `192.168.3.46` | Symmetra PX UPS | SNMP agent — facility power |
| `192.168.3.100` | NOC Operator Workstation | Browser — akses dashboard |
| `192.168.3.200-254` | Reserved | Expansion / future devices |

### 8.3 Service Management

```bash
# Urutan startup (dependency order):
sudo systemctl start influxdb        # 1. Database
sudo systemctl start telegraf        # 2. SNMP collector (polls 192.168.3.43-46)
sudo systemctl start vmtrapper-mw    # 3. Python middleware
sudo systemctl start grafana-server  # 4. Visualization
sudo systemctl start nginx           # 5. Internal web server / HTTPS
```

### 8.4 Systemd Unit File (middleware.py)

```ini
[Unit]
Description=VM-Trapper Middleware Bridge
After=influxdb.service
Requires=influxdb.service

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/enviroguard/telemetry
ExecStart=/usr/bin/python3 middleware.py
Restart=always
RestartSec=10
Environment=INFLUX_URL=http://127.0.0.1:8086
Environment=INFLUX_TOKEN=<token>
Environment=INFLUX_ORG=enviroguard

[Install]
WantedBy=multi-user.target
```

### 8.5 Monitoring & Health Check

```bash
# Cek status semua komponen:
systemctl status influxdb telegraf vmtrapper-mw grafana-server nginx

# Cek konektivitas SNMP ke PDU (OOB LAN):
snmpwalk -v2c -c enviroguard_ro 192.168.3.43 1.3.6.1.4.1.318.1.1.10.4.2.3

# Cek data flow:
influx query 'from(bucket:"raw_telemetry") |> range(start:-5m) |> count()' --org enviroguard

# Cek middleware stats:
journalctl -u vmtrapper-mw --since "5 minutes ago" | grep STATS

# Ping semua OOB devices:
for ip in 43 44 45 46; do ping -c 1 -W 1 192.168.3.$ip; done
```

---

## 9. Standar & Kepatuhan

### 9.1 Referensi Standar Industri

| Standar | Penerapan di EnviroGuard |
|---|---|
| **ASHRAE TC 9.9 (2021)** | Threshold suhu inlet 18-27°C, exhaust monitoring |
| **TIA-942** | Tier classification awareness dalam layout rack |
| **ISO 50001** | Energy monitoring via PDU power tracking |
| **EN 50600** | Data centre infrastructure management framework |
| **IEC 62040** | UPS monitoring integration (future) |

### 9.2 ASHRAE Thermal Guidelines (Applied)

```
    ┌─────────────────────────────────────────────────────┐
    │           ASHRAE TC 9.9 Class A1                     │
    │                                                       │
    │  Recommended Inlet Temperature:  18°C — 27°C         │
    │  Allowable Inlet Temperature:    15°C — 32°C         │
    │  Recommended Humidity:           40% — 60% RH        │
    │  Allowable Humidity:             20% — 80% RH        │
    │                                                       │
    │  ┌───┬───────────┬───────────┬──────────┬──────────┐ │
    │  │°C │  15   18  │  20   24  │  27  28  │  32  35  │ │
    │  │   │  ▓▓▓▓▓▓▓  │  ████████ │  ▓▓▓▓▓▓ │  ░░░░░░ │ │
    │  │   │  Allow.   │  Optimal  │  Allow.  │  DANGER  │ │
    │  │   │  Cold     │  Target   │  Warm    │  ALARM   │ │
    │  └───┴───────────┴───────────┴──────────┴──────────┘ │
    └─────────────────────────────────────────────────────┘
```

---

## 10. Roadmap & Rencana Pengembangan

### Phase 1 ✅ COMPLETE — Frontend Dashboard
- Thermal heatmap dengan heatmap.js
- 8 modul NOC (Environmental, Power, Cooling, Inventory, Network, Audit, Settings)
- SPA routing tanpa framework
- Dashboard siap di-deploy ke server internal OOB

### Phase 2 ✅ COMPLETE — VM-Trapper Pipeline Design
- Telegraf SNMP configuration
- Python middleware (cleaning, enrichment, aggregation)
- InfluxDB schema design (anti-cardinality)
- Grafana Flux query templates
- Spatial lookup CSV

### Phase 3 🔲 PLANNED — Backend Integration (OOB Deployment)
- [ ] Install InfluxDB v2 di server OOB (192.168.3.10)
- [ ] Install Telegraf dengan config SNMP ke PDU (192.168.3.43)
- [ ] Deploy middleware.py sebagai systemd service
- [ ] Install Grafana OSS + ACE.SVG plugin (offline package)
- [ ] Buat SVG floor plan dengan semantic ID
- [ ] Wire Grafana ke InfluxDB datacenter_environment bucket
- [ ] Generate self-signed SSL cert untuk internal HTTPS

### Phase 4 🔲 FUTURE — Advanced Features
- [ ] Machine Learning anomaly detection (Prophet/LSTM)
- [ ] Automated cooling optimization feedback loop
- [ ] Mobile push notification untuk Critical alerts
- [ ] Multi-site federation (DC01, DC02, DR Site)
- [ ] Historical capacity planning dengan trend analysis
- [ ] CFD (Computational Fluid Dynamics) integration

---

## File Repository Structure

```
enviroguard/
├── index.html                          # Frontend SPA — 549 lines
├── css/
│   └── styles.css                      # Dark theme CSS — enterprise NOC
├── js/
│   └── app.js                          # SPA router + 8 modules — 674 lines
├── telemetry/
│   ├── telegraf.conf                   # SNMP polling (30s/60s staggered)
│   ├── middleware.py                   # Python bridge — 513 lines, 5 classes
│   ├── lookup.csv                      # 50 sensors × 11 columns spatial map
│   ├── influx_setup.py                 # InfluxDB bucket bootstrap
│   ├── grafana_queries.flux            # 6 Flux query templates
│   ├── grafana_panel_config.json       # ACE.SVG thresholds & bindings
│   └── requirements.txt               # Python dependencies
├── dc_heatmap_vibe_coder_spec.html     # Original specification doc
└── ARCHITECTURE.md                     # ← THIS FILE
```

---

> **Dokumen ini adalah sumber kebenaran tunggal (Single Source of Truth) untuk arsitektur EnviroGuard Platform.**
> Seluruh sistem berjalan pada jaringan **Out-of-Band (OOB) `192.168.3.0/24`** — tidak ada koneksi internet publik.
> Setiap perubahan arsitektural harus direfleksikan di sini terlebih dahulu sebelum implementasi.
