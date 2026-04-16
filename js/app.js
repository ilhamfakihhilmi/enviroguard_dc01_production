// ═══ ENVIROGUARD – Data Center Thermal Operations Center ═══

// ── HEATMAP ──────────────────────────────────────
const heatmapInstance = h337.create({
    container: document.getElementById('heatmap-container'),
    radius: 110, // Increased for a softer, broader glow
    maxOpacity: 0.75,
    minOpacity: 0,
    blur: 0.90, // High blur for that smooth thermal vibe
    gradient: {
        '.2': '#38B8FF', // Cool blue
        '.45': '#00C896', // Optimal green
        '.65': '#FFAB30', // Warning amber
        '.85': '#FF4060', // Critical red
        '1.0': '#8B0020'  // Emergency dark red
    }
});

// ── HELPERS ──────────────────────────────────────
const calcDewPoint = (t, rh) => {
    const a = 17.27, b = 237.7;
    const alpha = ((a * t) / (b + t)) + Math.log(rh / 100.0);
    return (b * alpha) / (a - alpha);
};

// ── RACKS ─────────────────────────────────────────
const floorplan = document.getElementById('floorplan');
const racks = [];

function buildRacks() {
    floorplan.innerHTML = '';
    racks.length = 0;
    const scrollArea = document.querySelector('.heatmap-scroll-area');
    const W = scrollArea.offsetWidth, H = scrollArea.offsetHeight;
    const isMobile = window.innerWidth <= 900;

    const cfg = isMobile
        ? { rows: 5, cols: 20, rackW: 12, rackH: 22, gapX: 4, gapY: 18 }
        : { rows: 5, cols: 20, rackW: 34, rackH: 42, gapX: 10, gapY: 40 };

    const rmW = cfg.cols * cfg.rackW + (cfg.cols - 1) * cfg.gapX;
    const rmH = cfg.rows * cfg.rackH + (cfg.rows - 1) * cfg.gapY;
    const sx = (W - rmW) / 2 + (isMobile ? 0 : 20);
    const sy = ((H - rmH) / 2) + 15;



    let rackCount = 0;
    for (let r = 0; r < cfg.rows; r++) {
        if (r === 2) continue; // CAC Central Aisle
        for (let c = 0; c < cfg.cols; c++) {
            if (c === 9 || c === 10) continue; // Gap separating CAC-A and CAC-B
            if (rackCount >= 75) break; 
            
            const x = sx + c * (cfg.rackW + cfg.gapX);
            const y = sy + r * (cfg.rackH + cfg.gapY);
            const zone = c < 9 ? 'A' : 'B';
            
            // Map grid rows [0,1,3,4] to physical rows [1,2,3,4]
            const physRow = r < 2 ? r + 1 : r; 
            const letterIdx = c < 9 ? c : c - 2; // A-I, J-R
            const id = `3.0${physRow}${String.fromCharCode(65 + letterIdx)}`;

            const rack = {
                id, zone,
                ip: `192.168.3.${40 + rackCount}`,
                el: null,
                cx: x + cfg.rackW / 2,
                cy: y + cfg.rackH / 2,
                baseInlet: 0,
                basePower: 0,
                tempInlet: 0,
                tempExhaust: 0,
                humidity: 0,
                dewPoint: 0,
                airflowPct: 0,
                airflow: 0,
                power: 0,
                current: 0,
                capacity: 0,
                coolingKw: 0,
                fanSpeed: 0,
            };

            const el = document.createElement('div');
            el.className = 'rack';
            el.style.cssText = `left:${x}px;top:${y}px;width:${cfg.rackW}px;height:${cfg.rackH}px;`;

            // Mesh Overlay
            const mesh = document.createElement('div');
            mesh.className = 'rack-front-mesh';
            el.appendChild(mesh);

            // Status LEDs
            const leds = document.createElement('div');
            leds.className = 'rack-status-leds';
            leds.innerHTML = '<div class="led pwr"></div><div class="led tmp ok"></div>';
            el.appendChild(leds);

            const bar = document.createElement('div');
            bar.className = 'rack-heat-bar';
            bar.style.background = 'var(--accent)';
            el.appendChild(bar);

            const lbl = document.createElement('div');
            lbl.className = 'rack-label';
            lbl.innerText = id;
            el.appendChild(lbl);

            rack.el = el;
            el.onclick = e => { e.stopPropagation(); selectRack(rack); };
            floorplan.appendChild(el);
            racks.push(rack);
            rackCount++;
        }
    }

    const anomalies = racks.filter(r => r.tempExhaust > 38).length;
    document.getElementById('sb-racks').textContent = racks.length;
    document.getElementById('tbr-rack-count').textContent = racks.length;
    document.getElementById('tbr-anomalies').textContent = anomalies;

    if (!isMobile) buildFloorPlan(W, H, cfg, sx, sy, rmW, rmH);
}

// ── FLOOR PLAN SVG ────────────────────────────────
function buildFloorPlan(W, H, cfg, sx, sy, rmW, rmH) {
    const el = document.getElementById('room-bg');
    if (!el) return;

    const pad = 40; // room wall padding beyond rack area
    const roomX = sx - pad;
    const roomY = sy - pad;
    const roomW = rmW + pad * 2;
    const roomH = rmH + pad * 2;
    const tileSize = 40; // raised floor tile size

    // Vertical center aisle (between CAC-A and CAC-B: cols 9 and 10)
    const vAisleX = sx + 9 * (cfg.rackW + cfg.gapX) - (cfg.gapX / 2);
    const vAisleW = (2 * cfg.rackW) + (2 * cfg.gapX);

    // Horizontal aisle (between row 2 and row 4: index 2 gap)
    const hAisleY = sy + 2 * (cfg.rackH + cfg.gapY) - (cfg.gapY / 2);
    const hAisleH = cfg.rackH + cfg.gapY; // height of the row 2 gap

    // CRAC unit dimensions
    const cracW = 30, cracH = 56;

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

    function el2(tag, attrs) {
        const e = document.createElementNS(ns, tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        return e;
    }
    function text(x, y, content, attrs = {}) {
        const t = document.createElementNS(ns, "text");
        t.setAttribute("x", x);
        t.setAttribute("y", y);
        Object.entries(attrs).forEach(([k, v]) => t.setAttribute(k, v));
        t.textContent = content;
        return t;
    }

    // ── Defs: patterns & filters ──────────────────────
    const defs = document.createElementNS(ns, "defs");

    // Raised floor tile pattern
    const tilePatId = "tile-pat";
    const tilePat = el2("pattern", { id: tilePatId, width: tileSize, height: tileSize, patternUnits: "userSpaceOnUse" });
    tilePat.appendChild(el2("rect", { width: tileSize, height: tileSize, fill: "none" }));
    const tLine1 = el2("line", { x1: 0, y1: 0, x2: tileSize, y2: 0, stroke: "rgba(255,255,255,0.045)", "stroke-width": 1 });
    const tLine2 = el2("line", { x1: 0, y1: 0, x2: 0, y2: tileSize, stroke: "rgba(255,255,255,0.045)", "stroke-width": 1 });
    tilePat.appendChild(tLine1); tilePat.appendChild(tLine2);
    defs.appendChild(tilePat);
    svg.appendChild(defs);

    // ── 1. Background Fill ────────────────────────────
    svg.appendChild(el2("rect", { x: 0, y: 0, width: W, height: H, fill: "#040D1C" }));

    // ── 2. Room shell ─────────────────────────────────
    const wallThick = 8;
    svg.appendChild(el2("rect", {
        x: roomX - wallThick, y: roomY - wallThick,
        width: roomW + wallThick * 2, height: roomH + wallThick * 2,
        rx: 6, fill: "#0d1a2a", stroke: "rgba(255,255,255,0.18)", "stroke-width": 2
    }));
    svg.appendChild(el2("rect", {
        x: roomX, y: roomY, width: roomW, height: roomH,
        rx: 2, fill: "#071428", stroke: "rgba(255,255,255,0.07)", "stroke-width": 1
    }));

    // ── 3. Raised floor tiles ──────────────────────────
    svg.appendChild(el2("rect", { x: roomX, y: roomY, width: roomW, height: roomH, fill: `url(#${tilePatId})` }));

    // ── 4. Aisle highlight bands ──────────────────────
    const coldBandAlpha = "rgba(56,184,255,0.055)";
    const hotBandAlpha = "rgba(255,64,96,0.045)";

    // Cold aisles (behind first and last rows)
    svg.appendChild(el2("rect", { x: roomX, y: roomY, width: roomW, height: sy - roomY + 2, fill: coldBandAlpha }));
    svg.appendChild(el2("rect", { x: roomX, y: sy + rmH - 2, width: roomW, height: roomY + roomH - (sy + rmH), fill: coldBandAlpha }));

    // Hot aisle (the horizontal gap row 2)
    svg.appendChild(el2("rect", { x: roomX, y: hAisleY, width: roomW, height: hAisleH, fill: hotBandAlpha }));

    // Vertical main aisle
    svg.appendChild(el2("rect", { x: vAisleX, y: roomY, width: vAisleW, height: roomH, fill: "rgba(0,0,0,0.15)" }));

    // ── 5. Labels ─────────────────────────────────────
    const textStyle = { "font-family": "IBM Plex Mono, monospace", "font-size": 9, "font-weight": 700, "letter-spacing": 2, "text-anchor": "middle", "pointer-events": "none" };
    svg.appendChild(text(roomX + roomW / 2, roomY + 18, "COLD AISLE - ZONE A (CAC-A)", { ...textStyle, fill: "rgba(56,184,255,0.45)" }));
    svg.appendChild(text(roomX + roomW / 2, roomY + roomH - 8, "COLD AISLE - ZONE B (CAC-B)", { ...textStyle, fill: "rgba(56,184,255,0.45)" }));
    svg.appendChild(text(roomX + roomW / 2, hAisleY + hAisleH / 2 + 4, "HOT AISLE", { ...textStyle, fill: "rgba(255,64,96,0.45)" }));

    // Main vertical labels for CAC Zones
    svg.appendChild(text(sx + 3 * (cfg.rackW + cfg.gapX), roomY + roomH / 2, "CAC-A", { ...textStyle, fill: "rgba(255,255,255,0.05)", "font-size": 24 }));
    svg.appendChild(text(sx + 15 * (cfg.rackW + cfg.gapX), roomY + roomH / 2, "CAC-B", { ...textStyle, fill: "rgba(255,255,255,0.05)", "font-size": 24 }));

    // ── 6. Dashed lines ───────────────────────────────
    const dashLine = { stroke: "rgba(255,255,255,0.1)", "stroke-width": 1, "stroke-dasharray": "6 4", fill: "none" };
    svg.appendChild(el2("line", { x1: roomX, y1: hAisleY, x2: roomX + roomW, y2: hAisleY, ...dashLine }));
    svg.appendChild(el2("line", { x1: roomX, y1: hAisleY + hAisleH, x2: roomX + roomW, y2: hAisleY + hAisleH, ...dashLine }));
    svg.appendChild(el2("line", { x1: vAisleX, y1: roomY, x2: vAisleX, y2: roomY + roomH, ...dashLine }));
    svg.appendChild(el2("line", { x1: vAisleX + vAisleW, y1: roomY, x2: vAisleX + vAisleW, y2: roomY + roomH, ...dashLine }));

    // ── 7. Cooling Units (CRAC) ───────────────────────
    const cracColor = "#0a2540", cracBorder = "rgba(56,184,255,0.45)";
    const cracLabel = { "font-family": "IBM Plex Mono, monospace", "font-size": 7, "font-weight": 700, fill: "rgba(56,184,255,0.7)", "text-anchor": "middle", "pointer-events": "none" };

    const cracPositions = [
        { x: roomX - wallThick - cracW, y: sy, label: "PAC-1" },
        { x: roomX - wallThick - cracW, y: hAisleY + hAisleH, label: "PAC-2" },
        { x: roomX + roomW + wallThick, y: roomY + 15, label: "SUPPRESSION", isFire: true }
    ];

    cracPositions.forEach(p => {
        const g = document.createElementNS(ns, "g");
        if (p.isFire) {
            g.appendChild(el2("rect", { x: p.x, y: p.y, width: 22, height: 28, rx: 2, fill: "#1a0a0a", stroke: "rgba(255,64,96,0.45)", "stroke-width": 1.2 }));
            g.appendChild(el2("circle", { cx: p.x + 11, cy: p.y + 10, r: 5, fill: "none", stroke: "rgba(255,64,96,0.6)", "stroke-width": 1.5 }));
        } else {
            g.appendChild(el2("rect", { x: p.x, y: p.y, width: cracW, height: cracH, rx: 3, fill: cracColor, stroke: cracBorder, "stroke-width": 1.5 }));
            for (let i = 0; i < 5; i++) g.appendChild(el2("rect", { x: p.x + 4, y: p.y + 8 + i * 9, width: cracW - 8, height: 4, rx: 1, fill: "rgba(56,184,255,0.12)", stroke: "rgba(56,184,255,0.25)", "stroke-width": 0.5 }));
            g.appendChild(el2("circle", { cx: p.x + cracW - 6, cy: p.y + 6, r: 3, fill: "#00C896" }));
            g.appendChild(text(p.x + cracW / 2, p.y + cracH + 10, p.label, cracLabel));
        }
        svg.appendChild(g);
    });

    // ── 8. Structural details (Column / Door) ─────────
    svg.appendChild(text(roomX + roomW / 2, roomY - wallThick - 6, "SERVER ROOM · DC01 GANDUL · PRODUCTION FLOOR", {
        "font-family": "Barlow Condensed, sans-serif", "font-size": 11, "font-weight": 700, fill: "rgba(255,255,255,0.28)", "text-anchor": "middle", "letter-spacing": 2
    }));

    // UPS Room box detail
    svg.appendChild(el2("rect", { x: roomX + 5, y: roomY + 5, width: 50, height: 38, rx: 2, fill: "#0a1a28", stroke: "rgba(255,171,48,0.35)", "stroke-width": 1, "stroke-dasharray": "4 2" }));
    svg.appendChild(text(roomX + 30, roomY + 28, "UPS ROOM", { "font-family": "IBM Plex Mono, monospace", "font-size": 7, "font-weight": 700, fill: "rgba(255,171,48,0.45)", "text-anchor": "middle" }));

    el.innerHTML = '';
    el.appendChild(svg);
}

// ── DATA LOOP ─────────────────────────────────────
let activeRack = null;

let pacs = [
    { id: 'PAC-3.1', mode: 'Primary', supply: 0, return: 0, speed: 0, output: 0 },
    { id: 'PAC-3.2', mode: 'Primary', supply: 0, return: 0, speed: 0, output: 0 },
    { id: 'PAC-3.3', mode: 'Standby', supply: 0, return: 0, speed: 0, output: 0 },
    { id: 'PAC-3.4', mode: 'Standby', supply: 0, return: 0, speed: 0, output: 0 }
];
async function updateData() {
    let pts = [];
    let totalInlet = 0, totalDew = 0, totalPow = 0, avgAirflow = 0;
    let alertCount = 0;
    let worstAshrae = "OPTIMAL";

    // ── 1. REAL LIVE FETCH (with simulation fallback) ──
    let isApiLive = false;
    try {
        // Try real API first
        let res = await fetch('/api/telemetry');
        
        // Fallback to mock JSON file if API not found (404) or failed
        if (!res.ok) {
            res = await fetch('telemetry_mock.json');
        }

        if (res.ok) {
            const data = await res.json();
            if (data.status === "LIVE" && data.racks.length > 0) {
                isApiLive = true;
                const now = Date.now() / 1000;

                data.racks.forEach(rx => {
                    const localRack = racks.find(r => r.id === rx.id);
                    if (localRack) {
                        // Apply slight real-time drift on top of mock data to keep it 'alive'
                        const drift = Math.sin(now / 5 + localRack.id.charCodeAt(0)) * 0.2;
                        
                        localRack.tempInlet = parseFloat(rx.tempInlet) + drift;
                        localRack.tempExhaust = parseFloat(rx.tempExhaust) + (drift * 1.5);
                        localRack.humidity = parseFloat(rx.humidity) + (drift * 0.5);
                        localRack.power = parseFloat(rx.power) + (drift * 0.01);
                        localRack.current = (localRack.power * 1000) / 230;
                        localRack.capacity = parseFloat(rx.capacity);
                        localRack.airflowPct = parseFloat(rx.airflowPct);
                        localRack.airflow = localRack.airflowPct * 12; // Mock CFM conversion
                        localRack.fanSpeed = parseFloat(rx.fanSpeed);
                        localRack.dewPoint = calcDewPoint(localRack.tempInlet, localRack.humidity);
                    }
                });

                // Update PACs from JSON if available
                if (data.pacs) {
                    data.pacs.forEach((px, i) => {
                        const lp = pacs[i];
                        if (lp) {
                            lp.supply = px.supply;
                            lp.return = px.return;
                            lp.speed = px.speed;
                            lp.output = px.output;
                            lp.mode = px.mode;
                        }
                    });
                }
            }
        }
    } catch (e) {
        console.warn("API and Mock JSON both failed, entering standalone simulation mode.");
    }

    // ── 2. REALISTIC DATA CENTER SIMULATION (only if API is not live) ──
    if (!isApiLive) {
        const now = Date.now() / 1000;
        
        racks.forEach(rack => {
            // Deterministic base values based on Rack ID
            const rackHash = rack.id.split('').reduce((a, b) => (a << 5) - a + b.charCodeAt(0), 0);
            const isHighLoad = (rackHash % 7 === 0); // Some racks are naturally busier
            
            if (rack.tempExhaust === 0) {
                // Initial State
                rack.baseInlet = 19 + (rackHash % 4);
                rack.power = isHighLoad ? (5 + Math.random() * 3) : (1.5 + Math.random() * 2);
                rack.humidity = 45 + (rackHash % 10);
                rack.airflowPct = 70 + (rackHash % 20);
            }

            // Real-time drifting (fluctuations)
            const drift = Math.sin(now / 10 + rackHash) * 0.5;
            rack.tempInlet = rack.baseInlet + drift;
            
            // Exhaust is a function of (Inlet + PowerLoad / Airflow)
            const heatCoefficient = (rack.power * 2.5) / (rack.airflowPct / 100);
            rack.tempExhaust = rack.tempInlet + heatCoefficient + (Math.random() * 0.5);
            
            // Power fluctuations
            rack.power = Math.max(0.5, rack.power + (Math.random() - 0.5) * 0.02);
            rack.current = (rack.power * 1000) / 230; // Amps at 230V
            rack.capacity = (rack.power / 12) * 100; // Assume 12kW Max per rack
            
            // Humidity & Dew Point
            rack.humidity = Math.max(30, Math.min(60, rack.humidity + (Math.random() - 0.5) * 0.1));
            rack.dewPoint = calcDewPoint(rack.tempInlet, rack.humidity);
        });

        // Simulating PAC units connected to room heat
        const avgRoomTemp = racks.reduce((a, b) => a + b.tempExhaust, 0) / racks.length;
        pacs.forEach((p, i) => {
            const isStandby = p.mode === 'Standby';
            if (isStandby) {
                p.speed = 0; p.output = 0; p.supply = 22; p.return = 22.5;
            } else {
                p.speed = 45 + (avgRoomTemp - 30) * 2 + (Math.random() * 5);
                p.speed = Math.max(30, Math.min(100, p.speed));
                p.output = (p.speed / 100) * 150; // kW cooling
                p.supply = 16 + (Math.sin(now / 60 + i) * 0.5);
                p.return = p.supply + (avgRoomTemp - p.supply) * 0.8;
            }
        });
    }

    racks.forEach((rack) => {
        // Boundaries safety
        rack.tempExhaustSafeguard = Math.max(15, Math.min(52, rack.tempExhaust));
        
        let severity = 'OPTIMAL';
        if (rack.tempExhaust > 0) {
            if (rack.tempInlet >= 35 || rack.airflowPct <= 0 || rack.dewPoint >= 21) severity = 'EMERGENCY';
            else if (rack.tempInlet >= 32 || rack.dewPoint > 17 || rack.airflowPct <= 20) severity = 'CRITICAL';
            else if (rack.tempInlet > 27 || rack.dewPoint < 5.5 || rack.dewPoint > 15 || rack.airflowPct < 40) severity = 'WARNING';
        }
        
        if (severity === 'EMERGENCY') worstAshrae = 'EMERGENCY';
        else if (severity === 'CRITICAL' && worstAshrae !== 'EMERGENCY') worstAshrae = 'CRITICAL';
        else if (severity === 'WARNING' && worstAshrae === 'OPTIMAL') worstAshrae = 'WARNING';
        
        if (severity === 'CRITICAL' || severity === 'EMERGENCY') alertCount++;

        // Sync DOM Border/Color/LEDs
        if (rack.el) {
            rack.el.className = 'rack' + (severity === 'EMERGENCY' || severity === 'CRITICAL' ? ' danger' : severity === 'WARNING' ? ' warn' : '');
            
            const heatBar = rack.el.querySelector('.rack-heat-bar');
            if (heatBar) heatBar.style.background = severity === 'EMERGENCY' || severity === 'CRITICAL' ? 'var(--danger)' : severity === 'WARNING' ? 'var(--warn)' : 'transparent';
            
            const tempLed = rack.el.querySelector('.led.tmp');
            if (tempLed) {
                tempLed.className = 'led tmp ' + (severity === 'EMERGENCY' || severity === 'CRITICAL' ? 'danger' : severity === 'WARNING' ? 'warn' : 'ok');
            }
        }

        totalInlet += rack.tempInlet;
        totalDew += rack.dewPoint;
        totalPow += rack.power;
        avgAirflow += rack.airflowPct;

        // 1. Primary Exhaust Point (The source of heat)
        pts.push({ x: rack.cx, y: rack.cy, value: rack.tempExhaustSafeguard });

        // 2. Realistic "Exhaust Plume" (Heat drifting towards the hot aisle)
        // Row 0,1 exhaust DOWN; Row 3,4 exhaust UP towards Row 2 (Hot Aisle)
        const isUpper = racks.indexOf(rack) < 38; // Rows 0 & 1
        const plumeOffset = isUpper ? 35 : -35;
        pts.push({ 
            x: rack.cx + (Math.random() - 0.5) * 10, 
            y: rack.cy + plumeOffset, 
            value: rack.tempExhaustSafeguard * 0.9 // Plume is slightly cooler than source
        });

        if (activeRack && activeRack.id === rack.id) renderInspector(rack);
    });

    // 3. Adding PAC Cooling Points (Representing cold air injection)
    const scrollArea = document.querySelector('.heatmap-scroll-area');
    const W = scrollArea.offsetWidth, H = scrollArea.offsetHeight;
    if (W > 0) {
        // Cold Aisle A (Top)
        for (let x = 100; x < W; x += 150) {
            pts.push({ x: x, y: 50, value: 16 });
        }
        // Cold Aisle B (Bottom)
        for (let x = 100; x < W; x += 150) {
            pts.push({ x: x, y: H - 50, value: 17 });
        }
    }

    heatmapInstance.setData({ min: 15, max: 52, data: pts });

    const avgT = totalInlet / racks.length;
    const avgD = totalDew / racks.length;
    
    // UI KPI Updates
    document.getElementById('kpi-temp').textContent = avgT.toFixed(1) + ' °C';
    document.getElementById('kpi-temp-bar').style.width = Math.min(100, ((avgT - 18) / 10) * 100) + '%';
    
    document.getElementById('kpi-dewpoint').textContent = avgD.toFixed(1) + ' °C';
    let dpColor = (avgD > 17 || avgD < 5.5) ? 'var(--danger)' : (avgD > 15 ? 'var(--warn)' : 'var(--info)');
    document.getElementById('kpi-dewpoint').style.color = dpColor;
    document.getElementById('kpi-dp-bar').style.width = Math.min(100, ((avgD) / 20) * 100) + '%';
    document.getElementById('kpi-dp-bar').style.background = dpColor;

    document.getElementById('kpi-power').textContent = totalPow.toFixed(1) + ' kW';
    document.getElementById('kpi-power-sub').textContent = `of 750 kW (${((totalPow / 750) * 100).toFixed(1)}%)`;
    document.getElementById('kpi-power-bar').style.width = ((totalPow / 750) * 100) + '%';
    
    // PUE metric (safely guarded — kpi-pue element may not exist in all layouts)
    const pueEl = document.getElementById('kpi-pue');
    if (pueEl) pueEl.textContent = (1.35 + totalPow * .0002).toFixed(2);
    
    const ashraeUI = document.getElementById('kpi-ashrae');
    const ashraeBar = document.getElementById('kpi-ashrae-bar');
    ashraeUI.textContent = worstAshrae;
    if (worstAshrae === 'EMERGENCY' || worstAshrae === 'CRITICAL') { 
        ashraeUI.className = 'kpi-value danger'; 
        ashraeBar.style.background = 'var(--danger)'; 
        ashraeBar.style.width = '100%';
    } else if (worstAshrae === 'WARNING') { 
        ashraeUI.className = 'kpi-value warn'; 
        ashraeBar.style.background = 'var(--warn)'; 
        ashraeBar.style.width = '70%';
    } else { 
        ashraeUI.className = 'kpi-value ok'; 
        ashraeBar.style.background = 'var(--accent)'; 
        ashraeBar.style.width = '30%';
    }

    const alertUI = document.getElementById('kpi-alerts');
    alertUI.textContent = alertCount;
    alertUI.className = 'kpi-value ' + (alertCount > 0 ? 'danger' : 'ok');
    document.getElementById('kpi-alerts-bar').style.width = Math.min(100, alertCount * 10) + '%';
    document.getElementById('kpi-alerts-bar').style.background = alertCount > 0 ? 'var(--danger)' : 'var(--accent)';

    const ts = new Date().toTimeString().slice(0, 8);
    document.getElementById('tbr-sync').textContent = ts;
    document.getElementById('sb-sync').textContent = ts;

    if (document.getElementById('view-environmental').classList.contains('active')) {
        renderEnvironmental();
    }
    if (document.getElementById('view-power').classList.contains('active')) {
        renderPower();
    }
    if (document.getElementById('view-cooling').classList.contains('active')) renderCooling();
    if (document.getElementById('view-rack-inventory').classList.contains('active')) renderInventory();
}

// ── INSPECTOR ─────────────────────────────────────
function selectRack(rack) {
    if (activeRack) activeRack.el.classList.remove('selected');
    activeRack = rack;
    rack.el.classList.add('selected');
    document.body.classList.add('has-inspector');
    document.getElementById('insp-populated').style.display = 'flex';
    document.querySelector('.inspector').classList.add('open-mobile');
    document.getElementById('insp-rack-name').textContent = 'Rack ' + rack.id;
    document.getElementById('insp-rack-meta').textContent = `IP: ${rack.ip} · NetBotz · rPDU · InRow RC`;
    renderInspector(rack);

    // Auto-focus selected rack
    focusRack(rack);
    
    // Trigger layout adjustment
    setTimeout(triggerResize, 100); 
}

function focusRack(rack) {
    const viewport = document.querySelector('.heatmap-viewport');
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    
    // Target position: center of the remaining viewport
    const targetX = rect.width / 2;
    const targetY = rect.height / 2;
    
    // Animate to center the rack
    thermalMapState.x = targetX - (rack.cx * thermalMapState.scale);
    thermalMapState.y = targetY - (rack.cy * thermalMapState.scale);
    updateMapTransform();
}

function triggerResize() {
    // With fixed dimensions, we just need to notify heatmap.js of its container size
    // but the racks stay at their fixed positions.
    const scrollArea = document.querySelector('.heatmap-scroll-area');
    if (heatmapInstance && scrollArea) {
        heatmapInstance._renderer.setDimensions(scrollArea.offsetWidth, scrollArea.offsetHeight);
    }
}

function renderInspector(rack) {
    const isHot = rack.tempExhaust >= 38;
    const isWarm = rack.tempExhaust >= 30;
    const badge = document.getElementById('insp-status');
    if (isHot) { badge.textContent = 'CRITICAL'; badge.className = 'insp-status-badge danger'; }
    else if (isWarm) { badge.textContent = 'WARNING'; badge.className = 'insp-status-badge warn'; }
    else { badge.textContent = 'NORMAL'; badge.className = 'insp-status-badge ok'; }

    const delta = rack.tempExhaust - rack.tempInlet;
    const dc = delta > 14 ? 'var(--danger)' : delta > 10 ? 'var(--warn)' : 'var(--accent)';
    const ec = isHot ? 'var(--danger)' : isWarm ? 'var(--warn)' : 'var(--text-1)';

    // Overview
    document.getElementById('ov-inlet').innerHTML = rack.tempInlet.toFixed(1) + '<span class="temp-cell-unit">°C</span>';
    const exEl = document.getElementById('ov-exhaust');
    exEl.innerHTML = rack.tempExhaust.toFixed(1) + '<span class="temp-cell-unit">°C</span>';
    exEl.style.color = ec;
    document.getElementById('ov-delta').textContent = '+' + delta.toFixed(1) + '°C';
    document.getElementById('ov-delta').style.color = dc;
    document.getElementById('ov-delta-bar').style.cssText = `width:${Math.min(100, (delta / 20) * 100)}%;background:${dc}`;
    document.getElementById('ov-power').textContent = rack.power.toFixed(2) + ' kW';
    const cc = rack.capacity > 85 ? 'var(--danger)' : 'var(--info)';
    document.getElementById('ov-cap').textContent = rack.capacity.toFixed(1) + ' %';
    document.getElementById('ov-cap-bar').style.cssText = `width:${rack.capacity}%;background:${cc}`;
    document.getElementById('ov-cool').textContent = rack.coolingKw.toFixed(1) + ' kW';
    document.getElementById('ov-fan').textContent = rack.fanSpeed.toFixed(0) + ' %';
    const fc = rack.fanSpeed > 90 ? 'var(--warn)' : 'var(--info)';
    document.getElementById('ov-fan-bar').style.cssText = `width:${rack.fanSpeed}%;background:${fc}`;

    // Sensors (ASHRAE Evaluated)
    document.getElementById('s-inlet').textContent = rack.tempInlet.toFixed(1) + ' °C';
    document.getElementById('s-exhaust').textContent = rack.tempExhaust.toFixed(1) + ' °C';
    document.getElementById('s-exhaust').className = 'metric-val ' + (isHot ? 'danger' : isWarm ? 'warn' : '');
    
    let dp = rack.dewPoint;
    let dpColor = (dp > 17 || dp < 5.5) ? 'var(--danger)' : (dp > 15 ? 'var(--warn)' : 'var(--text-1)');
    document.getElementById('s-dewpoint').innerHTML = `<span style="color:${dpColor}">${dp.toFixed(1)} °C</span>`;
    
    document.getElementById('s-humidity').textContent = rack.humidity.toFixed(1) + ' %';
    document.getElementById('s-hum-bar').style.width = rack.humidity + '%';
    
    let af = rack.airflowPct;
    let afColor = af <= 20 ? 'var(--danger)' : af < 40 ? 'var(--warn)' : 'var(--text-1)';
    document.getElementById('s-airflow').innerHTML = `<span style="color:${afColor}">${af.toFixed(0)}% (${rack.airflow.toFixed(0)} CFM)</span>`;

    // Power (Tier 3 Redundant Stable Simulation)
    document.getElementById('p-power').textContent = rack.power.toFixed(2) + ' kW';
    document.getElementById('p-apparent').textContent = (rack.power / 0.98).toFixed(2) + ' kVA';
    document.getElementById('p-current').textContent = rack.current.toFixed(1) + ' A';
    document.getElementById('p-voltage').textContent = (230 + (Math.random() - .5) * 0.5).toFixed(1) + ' V'; // Ultra stable 230V
    document.getElementById('p-pf').textContent = '0.98'; // Standard enterprise equipment
    document.getElementById('p-energy').textContent = (rack.power * 24).toFixed(1) + ' kWh';
    document.getElementById('p-cap').textContent = rack.capacity.toFixed(1) + ' %';
    document.getElementById('p-cap-bar').style.cssText = `width:${rack.capacity}%;background:${cc}`;

    // Cooling
    document.getElementById('c-output').textContent = rack.coolingKw.toFixed(1) + ' kW';
    document.getElementById('c-fan').textContent = rack.fanSpeed.toFixed(0) + ' %';
    document.getElementById('c-fan-bar').style.cssText = `width:${rack.fanSpeed}%;background:${fc}`;
    document.getElementById('c-supply').textContent = (rack.tempInlet - 2).toFixed(1) + ' °C';
    document.getElementById('c-return').textContent = rack.tempExhaust.toFixed(1) + ' °C';
    document.getElementById('c-cfm').textContent = rack.airflow.toFixed(0) + ' CFM';
    document.getElementById('c-cop').textContent = (rack.coolingKw / rack.power).toFixed(2);
}

function closeInspector() {
    if (activeRack) { activeRack.el.classList.remove('selected'); activeRack = null; }
    document.body.classList.remove('has-inspector');
    document.getElementById('insp-populated').style.display = 'none';
    document.querySelector('.inspector').classList.remove('open-mobile');
    
    // Re-center or adjust layout when inspector closes
    setTimeout(triggerResize, 100);
}

document.getElementById('heatmap-container').onclick = () => {
    closeInspector();
};

// ── TOOLBAR ───────────────────────────────────────
function setLayer(btn) {
    btn.closest('.toolbar-group').querySelectorAll('.tbr-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
}

function setScale(btn) {
    btn.closest('.toolbar-group').querySelectorAll('.tbr-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
}

// ── TABS ──────────────────────────────────────────
function switchTab(name, btn) {
    document.querySelectorAll('.insp-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + name).classList.add('active');
}

// ── CLOCK ─────────────────────────────────────────
setInterval(() => {
    document.getElementById('sb-clock').textContent = new Date().toTimeString().slice(0, 8);
}, 1000);

// ── RESIZE ────────────────────────────────────────
window.addEventListener('resize', () => {
    const scrollArea = document.querySelector('.heatmap-scroll-area');
    heatmapInstance._renderer.setDimensions(scrollArea.offsetWidth, scrollArea.offsetHeight);
    buildRacks();
    updateData();
});

// ── SPA ROUTING & DCE MODULES ─────────────────────
function switchView(viewId) {
    document.querySelectorAll('.page-view').forEach(v => v.classList.remove('active'));
    
    const target = document.getElementById('view-' + viewId);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    const navBtn = document.getElementById('nav-' + viewId);
    if (navBtn) navBtn.classList.add('active');

    closeInspector();

    const bcActive = document.querySelector('.bc-active');
    if (bcActive) {
        if (viewId === 'thermal-map') bcActive.textContent = 'Thermal Map';
        else if (viewId === 'environmental') bcActive.textContent = 'Environmental';
        else if (viewId === 'power') bcActive.textContent = 'Power (rPDU)';
        else if (viewId === 'cooling') bcActive.textContent = 'Cooling Units';
        else if (viewId === 'rack-inventory') bcActive.textContent = 'Rack Inventory';
        else if (viewId === 'network') bcActive.textContent = 'Network Topology';
        else if (viewId === 'audit') bcActive.textContent = 'Audit Log';
        else if (viewId === 'settings') bcActive.textContent = 'Settings';
    }
    
    // Force immediate render if switching to generated views
    if (viewId === 'environmental') renderEnvironmental();
    if (viewId === 'power') renderPower();
    if (viewId === 'cooling') renderCooling();
    if (viewId === 'rack-inventory') renderInventory();
    if (viewId === 'network') renderNetwork();
    if (viewId === 'audit') renderAudit();
    if (viewId === 'settings') renderSettings();
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('nav-thermal-map').addEventListener('click', () => switchView('thermal-map'));
    document.getElementById('nav-environmental').addEventListener('click', () => switchView('environmental'));
    document.getElementById('nav-power').addEventListener('click', () => switchView('power'));
    document.getElementById('nav-cooling').addEventListener('click', () => switchView('cooling'));
    document.getElementById('nav-rack-inventory').addEventListener('click', () => switchView('rack-inventory'));
    document.getElementById('nav-network').addEventListener('click', () => switchView('network'));
    document.getElementById('nav-audit').addEventListener('click', () => switchView('audit'));
    document.getElementById('nav-settings').addEventListener('click', () => switchView('settings'));

    initZoomPan();
});

// ── ZOOM & PAN ────────────────────────────────────
let thermalMapState = { scale: 0.65, x: 80, y: 40, isDragging: false, startX: 0, startY: 0 };
let inventoryMapState = { scale: 1.0, x: 20, y: 20, isDragging: false, startX: 0, startY: 0 };

function updateMapTransform() {
    const area = document.querySelector('.heatmap-scroll-area');
    if (area) area.style.transform = `translate(${thermalMapState.x}px, ${thermalMapState.y}px) scale(${thermalMapState.scale})`;
}

function updateInvTransform() {
    const area = document.querySelector('.inv-floorplan-wrapper');
    if (area) area.style.transform = `translate(${inventoryMapState.x}px, ${inventoryMapState.y}px) scale(${inventoryMapState.scale})`;
}

window.zoomMap = function(dir) {
    const viewport = document.querySelector('.heatmap-viewport');
    if (!viewport) return;
    const delta = dir > 0 ? 0.15 : -0.15;
    const newScale = Math.min(Math.max(0.4, thermalMapState.scale + delta), 3.0);
    const rect = viewport.getBoundingClientRect();
    const mx = rect.width / 2, my = rect.height / 2;
    const wx = (mx - thermalMapState.x) / thermalMapState.scale;
    const wy = (my - thermalMapState.y) / thermalMapState.scale;
    thermalMapState.x = mx - wx * newScale;
    thermalMapState.y = my - wy * newScale;
    thermalMapState.scale = newScale;
    updateMapTransform();
};

window.resetMap = function() {
    thermalMapState.scale = 0.85;
    thermalMapState.x = 50;
    thermalMapState.y = 20;
    updateMapTransform();
};

function initZoomPan() {
    const hv = document.querySelector('.heatmap-viewport');
    const iv = document.querySelector('.inv-floorplan'); // This will exist after renderInventory

    const setup = (viewport, state, updateFn) => {
        if (!viewport) return;
        viewport.onwheel = e => {
            if (!document.getElementById('view-thermal-map').classList.contains('active') && 
                !document.getElementById('view-rack-inventory').classList.contains('active')) return;
            e.preventDefault();
            const delta = e.deltaY > 0 ? -0.1 : 0.1;
            const newScale = Math.min(Math.max(0.4, state.scale + delta), 4.0);
            const rect = viewport.getBoundingClientRect();
            const mx = e.clientX - rect.left, my = e.clientY - rect.top;
            const wx = (mx - state.x) / state.scale, wy = (my - state.y) / state.scale;
            state.x = mx - wx * newScale; state.y = my - wy * newScale;
            state.scale = newScale; updateFn();
        };
        viewport.onmousedown = e => {
            if (e.button !== 0) return;
            state.isDragging = true;
            state.startX = e.clientX - state.x;
            state.startY = e.clientY - state.y;
            viewport.style.cursor = 'grabbing';
        };
    };

    setup(hv, thermalMapState, updateMapTransform);
    
    window.onmousemove = e => {
        if (thermalMapState.isDragging) {
            thermalMapState.x = e.clientX - thermalMapState.startX;
            thermalMapState.y = e.clientY - thermalMapState.startY;
            updateMapTransform();
        }
        if (inventoryMapState.isDragging) {
            inventoryMapState.x = e.clientX - inventoryMapState.startX;
            inventoryMapState.y = e.clientY - inventoryMapState.startY;
            updateInvTransform();
        }
    };
    window.onmouseup = () => {
        thermalMapState.isDragging = false;
        inventoryMapState.isDragging = false;
        if (hv) hv.style.cursor = 'grab';
        const iv = document.querySelector('.inv-floorplan');
        if (iv) iv.style.cursor = 'grab';
    };
}

// Mock Environmental Sensor View
function renderEnvironmental() {
    const envContent = document.getElementById('env-content');
    if (!envContent) return;
    
    let html = `
    <div class="data-card" style="margin-bottom: 24px; border: 1px solid var(--border-strong); border-radius: 8px; overflow:hidden;">
        <div class="dc-head" style="font-size: 14px; padding: 14px 18px; border-bottom: 1px solid var(--border-strong); background: var(--bg-surface);">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" style="width:16px; height:16px; margin-right:8px; display:inline-block; vertical-align:middle;">
                <circle cx="8" cy="8" r="3"/>
                <path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.2 3.2l1.4 1.4M11.4 11.4l1.4 1.4M3.2 12.8l1.4-1.4M11.4 4.6l1.4-1.4"/>
            </svg>
            <span style="vertical-align:middle; font-weight:600;">Active Environmental Alarms (NetBotz)</span>
        </div>
        <div class="dc-body" style="padding: 0; overflow-x: auto;">
            <table class="data-table" style="width: 100%; border-collapse: collapse; font-size: 13px;">
                <thead style="background: var(--bg-base); color: var(--text-2); text-align: left; font-size: 11px; text-transform: uppercase; border-bottom: 1px solid var(--border-strong);">
                    <tr>
                        <th style="padding: 12px 18px;">Severity</th>
                        <th style="padding: 12px 18px;">Device</th>
                        <th style="padding: 12px 18px;">Alarm Description</th>
                        <th style="padding: 12px 18px;">Value</th>
                        <th style="padding: 12px 18px;">Timestamp</th>
                    </tr>
                </thead>
                <tbody>
    `;

    const criticalRacks = racks.filter(r => r.tempExhaust > 40);
    const warnRacks = racks.filter(r => r.tempExhaust > 35 && r.tempExhaust <= 40);
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-US', {hour12:false});

    criticalRacks.forEach(r => {
        html += `
        <tr style="border-bottom: 1px solid var(--border); background: rgba(255, 64, 96, 0.05);">
            <td style="padding: 12px 18px;"><span style="color:var(--danger); font-weight:700;">CRITICAL</span></td>
            <td style="padding: 12px 18px; font-family:'IBM Plex Mono';">NetBotz ${r.id}</td>
            <td style="padding: 12px 18px;">Exhaust Temperature Threshold Exceeded</td>
            <td style="padding: 12px 18px; color:var(--danger); font-weight:700;">${r.tempExhaust.toFixed(1)} °C</td>
            <td style="padding: 12px 18px; color:var(--text-3); font-family:'IBM Plex Mono'; font-size: 11px;">${timeStr}</td>
        </tr>`;
    });

    warnRacks.slice(0, 3).forEach(r => {
        html += `
        <tr style="border-bottom: 1px solid var(--border);">
            <td style="padding: 12px 18px;"><span style="color:var(--warn); font-weight:700;">WARNING</span></td>
            <td style="padding: 12px 18px; font-family:'IBM Plex Mono';">NetBotz ${r.id}</td>
            <td style="padding: 12px 18px;">High Inlet Temperature Warning</td>
            <td style="padding: 12px 18px; color:var(--warn); font-weight:700;">${r.tempInlet.toFixed(1)} °C</td>
            <td style="padding: 12px 18px; color:var(--text-3); font-family:'IBM Plex Mono'; font-size: 11px;">${timeStr}</td>
        </tr>`;
    });

    if (criticalRacks.length === 0 && warnRacks.length === 0) {
        html += `<tr><td colspan="5" style="padding: 24px; text-align: center; color: var(--text-3);">No active environmental alarms</td></tr>`;
    }

    html += `
                </tbody>
            </table>
        </div>
    </div>
    
    <div class="data-card" style="border: 1px solid var(--border-strong); border-radius: 8px; overflow:hidden;">
        <div class="dc-head" style="font-size: 14px; padding: 14px 18px; border-bottom: 1px solid var(--border-strong); background: var(--bg-surface);">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" style="width:16px; height:16px; margin-right:8px; display:inline-block; vertical-align:middle;">
                <rect x="1" y="3" width="14" height="4" rx="1"/>
                <rect x="1" y="9" width="14" height="4" rx="1"/>
            </svg>
            <span style="vertical-align:middle; font-weight:600;">Rack Sensor Readings (Live Polling)</span>
        </div>
        <div class="dc-body" style="padding: 0; overflow-x: auto;">
            <table class="data-table" style="width: 100%; border-collapse: collapse; font-size: 13px;">
                <thead style="background: var(--bg-base); color: var(--text-2); text-align: left; font-size: 11px; text-transform: uppercase; border-bottom: 1px solid var(--border-strong);">
                    <tr>
                        <th style="padding: 12px 18px;">Rack ID</th>
                        <th style="padding: 12px 18px;">IP Address</th>
                        <th style="padding: 12px 18px;">Inlet Temp</th>
                        <th style="padding: 12px 18px;">Exhaust Temp</th>
                        <th style="padding: 12px 18px;">Humidity</th>
                        <th style="padding: 12px 18px;">Airflow</th>
                    </tr>
                </thead>
                <tbody>
    `;

    racks.slice(0, 15).forEach(r => { // Show first 15 for demo layout
        html += `
        <tr style="border-bottom: 1px solid var(--border);">
            <td style="padding: 10px 18px; font-weight: 600;">${r.id}</td>
            <td style="padding: 10px 18px; font-family:'IBM Plex Mono'; color:var(--text-2); font-size:11px;">${r.ip}</td>
            <td style="padding: 10px 18px; font-family:'IBM Plex Mono';"><span style="color:${r.tempInlet > 27 ? 'var(--warn)' : 'var(--text-1)'}">${r.tempInlet.toFixed(1)} °C</span></td>
            <td style="padding: 10px 18px; font-family:'IBM Plex Mono';"><span style="color:${r.tempExhaust > 40 ? 'var(--danger)' : r.tempExhaust > 35 ? 'var(--warn)' : 'var(--text-1)'}">${r.tempExhaust.toFixed(1)} °C</span></td>
            <td style="padding: 10px 18px; font-family:'IBM Plex Mono';">${r.humidity.toFixed(1)} %</td>
            <td style="padding: 10px 18px; font-family:'IBM Plex Mono'; text-align:right;">${r.airflow.toFixed(0)} CFM</td>
        </tr>`;
    });

    html += `
                </tbody>
            </table>
        </div>
    </div>
    `;

    envContent.innerHTML = html;
}

function renderPower() {
    const powerContent = document.getElementById('power-content');
    if (!powerContent) return;
    
    let totalPow = 0;
    racks.forEach(r => totalPow += r.power);
    
    let html = `
    <div style="display:flex; flex-direction:row; gap:24px; min-height:500px; flex-wrap:wrap;">
        
        <!-- Left Panel: Main UPS -->
        <div class="data-card" style="flex:1.5; min-width:350px; position:relative; border: 1px solid var(--border-strong); border-radius: 12px; overflow:hidden; background:var(--bg-surface);">
            <div style="position:absolute; inset:0;">
                <img src="assets/ups_unit.png" style="width:100%; height:100%; object-fit:cover; opacity:0.8;">
                <div style="position:absolute; inset:0; background:linear-gradient(to right, rgba(10,13,18,0.95) 0%, rgba(10,13,18,0.6) 60%, rgba(10,13,18,0) 100%);"></div>
            </div>
            
            <div style="position:relative; z-index:10; padding:32px; display:flex; flex-direction:column; height:100%; justify-content:space-between;">
                <div>
                    <div style="font-size: 14px; color: var(--info); text-transform: uppercase; font-weight: 800; letter-spacing: 2px; margin-bottom: 8px;">Main Utility & UPS Feed</div>
                    <div style="font-size: 24px; font-weight: 700; color: var(--text-1); margin-bottom: 32px;">Industrial Modular UPS - 2N</div>
                    
                    <div style="background:rgba(0,0,0,0.6); backdrop-filter:blur(8px); border:1px solid var(--border-strong); border-radius:8px; padding:24px; width:max-content; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                        <div style="font-size: 11px; color: var(--text-3); text-transform: uppercase; font-weight: 700; letter-spacing: 1px; margin-bottom: 8px;">Active IT Load</div>
                        <div style="font-family: 'Barlow Condensed'; font-size: 56px; font-weight: 700; color: var(--info); line-height: 1; text-shadow: 0 0 20px rgba(0,190,150,0.4);">${totalPow.toFixed(1)} <span style="font-size: 24px; color: var(--text-2);">kW</span></div>
                        
                        <div style="margin-top: 28px;">
                            <div style="display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 8px; color: var(--text-2); font-weight: 600;">
                                <span>Site Capacity (750 kW)</span>
                                <span>${((totalPow/750)*100).toFixed(1)}%</span>
                            </div>
                            <div style="height: 6px; background: rgba(255,255,255,0.1); border-radius: 3px; overflow: hidden; width:280px;">
                                <div style="height: 100%; width: ${((totalPow/750)*100)}%; background: var(--info); transition: width 0.5s;"></div>
                            </div>
                        </div>
                        
                        <div style="display: flex; gap:24px; margin-top:24px; border-top:1px solid var(--border); padding-top:16px;">
                            <div>
                                <div style="font-size:10px; color:var(--text-3);">VOLTAGE (L-N)</div>
                                <div style="font-family:'IBM Plex Mono'; font-weight:700; color:var(--text-1); font-size:14px;">230.1 V</div>
                            </div>
                            <div>
                                <div style="font-size:10px; color:var(--text-3);">FREQUENCY</div>
                                <div style="font-family:'IBM Plex Mono'; font-weight:700; color:var(--text-1); font-size:14px;">50.0 Hz</div>
                            </div>
                            <div>
                                <div style="font-size:10px; color:var(--text-3);">BATTERY</div>
                                <div style="font-family:'IBM Plex Mono'; font-weight:700; color:var(--accent); font-size:14px;">100% (Charged)</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
        
        <!-- Right Panel: Top 15 PDU Feeds List -->
        <div class="data-card" style="flex:1; min-width:320px; display:flex; flex-direction:column; border: 1px solid var(--border-strong); border-radius: 12px; overflow:hidden; background:var(--bg-surface);">
            <div class="dc-head" style="font-size: 14px; padding: 20px; border-bottom: 1px solid var(--border-strong); background: var(--bg-base); font-weight:600; display:flex; justify-content:space-between; align-items:center;">
                <span>Rack PDU Core Feeds</span>
                <span style="font-size:11px; padding:4px 8px; border-radius:4px; background:rgba(255,171,48,0.1); border:1px solid var(--warn); color:var(--warn); display:flex; gap:6px; align-items:center;">
                    <span style="display:inline-block; width:6px; height:6px; border-radius:50%; background:var(--warn); animation: pulse 1s infinite alternate;"></span> Top Loads
                </span>
            </div>
            
            <div class="dc-body" style="padding: 0; overflow-y: auto; height:450px;">
                <div style="display:grid; grid-template-columns: 2fr 1fr 1fr 1.5fr; gap:12px; padding:12px 20px; border-bottom:1px solid var(--border-strong); font-size:11px; color:var(--text-3); text-transform:uppercase; font-weight:700; position:sticky; top:0; background:var(--bg-base); z-index:10; border-bottom: 1px solid var(--border-strong);">
                    <div>Rack ID</div>
                    <div>PDU A/B</div>
                    <div>Total Pow</div>
                    <div style="text-align:right;">Status</div>
                </div>
    `;

    // Sort racks by highest load first
    let sortedRacks = [...racks].sort((a,b) => b.power - a.power);

    sortedRacks.slice(0, 15).forEach(r => {
        // Splitting 50/50 exactly (Tier 3 Active/Active PDU setup)
        const splitLoad = r.current / 2; 
        const pduA = splitLoad + (Math.random() * 0.2 - 0.1); 
        const pduB = splitLoad - (Math.random() * 0.2 - 0.1); 
        const warn = r.power > 8;
        
        html += `
        <div style="display:grid; grid-template-columns: 2fr 1fr 1fr 1.5fr; gap:16px; padding:20px 24px; border-bottom:1px solid var(--border-strong); font-size:15px; align-items:center; transition: background 0.2s;">
            <div style="font-weight: 700; color:var(--text-1); font-size:16px;">${r.id} <br><span style="font-size:12px; color:var(--text-3); font-family:'IBM Plex Mono'; font-weight:normal; margin-top:4px; display:inline-block;">${r.ip}</span></div>
            <div style="font-family:'IBM Plex Mono'; font-size:14px; display:flex; flex-direction:column; gap:4px;">
                <div style="color:${warn ? 'var(--warn)' : 'var(--text-1)'}; font-weight:bold;">${pduA.toFixed(1)} A</div>
                <div style="color:${warn ? 'var(--warn)' : 'var(--text-2)'}; font-size:12px;">${Math.max(0, pduB).toFixed(1)} A</div>
            </div>
            <div style="font-family:'IBM Plex Mono'; font-weight: 800; color:var(--info); font-size:18px;">${r.power.toFixed(2)} <span style="font-size:12px; color:var(--text-3); font-weight:normal;">kW</span></div>
            <div style="display:flex; justify-content:flex-end;">
                <span style="color:${warn ? 'var(--warn)' : 'var(--accent)'}; font-size: 11px; font-weight: 800; letter-spacing:0.5px; background: ${warn ? 'rgba(255, 171, 48, 0.15)' : 'rgba(0, 200, 150, 0.15)'}; padding: 6px 14px; border-radius: 6px; border:1px solid ${warn ? 'rgba(255,171,48,0.5)' : 'rgba(0,200,150,0.5)'}; width:95px; text-align:center;">${warn ? 'HIGH LOAD' : 'NORMAL'}</span>
            </div>
        </div>`;
    });

    html += `
            </div>
        </div>
    </div>
    <style>@keyframes pulse { from{opacity:0.5;} to{opacity:1;} }</style>
    `;

    powerContent.innerHTML = html;
}

function renderCooling() {
    const el = document.getElementById('cooling-content');
    if (!el) return;
    
    let html = `
    <div style="margin-bottom: 24px;">
        <h3 style="font-size: 20px; margin-bottom: 8px; color: var(--text-base);">Precision Air Conditioning (PAC) Units</h3>
        <p style="color: var(--text-3); font-size: 14px;">Live Telemetry & Component Overview of Data Center Cooling Output via Modbus/SNMP Gateways.</p>
    </div>
    <div style="display:flex; gap:28px; width:100%; flex-wrap:wrap;">`;
    
    pacs.forEach((p, index) => {
        const imgSrc = 'assets/pac_cooling_unit.png';
        const isRun = p.mode === 'Primary';
        const toneColor = isRun ? 'var(--info)' : 'var(--warn)';
        
        html += `
        <div class="data-card" style="flex:1; min-width:320px; border:1px solid var(--border-strong); border-radius:12px; overflow:hidden; background:var(--bg-surface); position:relative;">
            <!-- Visual Graphic Section -->
            <div style="height:220px; width:100%; position:relative;">
                <img src="${imgSrc}" style="width:100%; height:100%; object-fit:cover; opacity: ${isRun ? '0.85' : '0.4'};">
                <div style="position:absolute; inset:0; background:linear-gradient(to top, var(--bg-surface) 0%, rgba(10,13,18,0) 80%);"></div>
                
                <!-- HUD Badges -->
                <div style="position:absolute; top:16px; left:16px; background:rgba(0,0,0,0.6); backdrop-filter:blur(4px); padding:8px 14px; border-radius:8px; border:1px solid var(--border); font-family:'IBM Plex Mono'; font-size:12px; font-weight:bold; color:var(--text-1); box-shadow: 0 4px 12px rgba(0,0,0,0.5);">
                    ${p.id}
                </div>
                <div style="position:absolute; top:16px; right:16px; background:${isRun ? 'rgba(0,190,150,0.15)' : 'rgba(255,171,48,0.15)'}; backdrop-filter:blur(4px); padding:6px 12px; border-radius:20px; border:1px solid ${toneColor}; font-family:'Barlow'; font-size:11px; font-weight:bold; letter-spacing:1px; color:${toneColor}; text-shadow: 0 0 10px ${toneColor};">
                    ${isRun ? 'RUNNING' : 'STANDBY'}
                </div>
                
                <!-- Live Temp Overlay Panel -->
                <div style="position:absolute; bottom:20px; left:20px; right:20px; display:flex; justify-content:space-between; gap:20px;">
                    <div style="background:rgba(0,0,0,0.75); backdrop-filter:blur(8px); border:1px solid var(--border-strong); border-radius:10px; padding:16px; flex:1; box-shadow: 0 8px 16px rgba(0,0,0,0.6);">
                        <div style="font-size:12px; color:var(--text-3); text-transform:uppercase; margin-bottom:8px; font-weight: 700; letter-spacing:1px;">CWS Temp (Supply)</div>
                        <div style="display:flex; align-items:flex-end; gap:6px;">
                            <div style="font-family:'IBM Plex Mono'; font-size:28px; font-weight:bold; color:var(--info); line-height:1;">${p.supply.toFixed(1)}</div>
                            <div style="font-size:16px; color:var(--text-2); margin-bottom:2px; font-weight:bold;">°C</div>
                        </div>
                    </div>
                    <div style="background:rgba(0,0,0,0.75); backdrop-filter:blur(8px); border:1px solid var(--border-strong); border-radius:10px; padding:16px; flex:1; box-shadow: 0 8px 16px rgba(0,0,0,0.6);">
                        <div style="font-size:12px; color:var(--text-3); text-transform:uppercase; margin-bottom:8px; font-weight: 700; letter-spacing:1px;">CWR Temp (Return)</div>
                        <div style="display:flex; align-items:flex-end; gap:6px;">
                            <div style="font-family:'IBM Plex Mono'; font-size:28px; font-weight:bold; color:${isRun ? 'var(--warn)' : 'var(--text-2)'}; line-height:1;">${p.return.toFixed(1)}</div>
                            <div style="font-size:16px; color:var(--text-2); margin-bottom:2px; font-weight:bold;">°C</div>
                        </div>
                    </div>
                </div>
            </div>
            
            <!-- Performance Section -->
            <div style="padding:28px;">
                <div style="display:flex; justify-content:space-between; margin-bottom:12px; font-size:15px;">
                    <span style="color:var(--text-2); font-weight: 600;">VFD Fan Speed</span>
                    <span style="font-family:'IBM Plex Mono'; color:var(--text-1); font-weight:bold; font-size: 18px;">${p.speed.toFixed(0)} %</span>
                </div>
                <div style="height:8px; background:var(--bg-base); border-radius:4px; border:1px solid var(--border); overflow:hidden; margin-bottom:26px;">
                    <div style="height:100%; background:var(--accent); width:${p.speed}%; transition: width 0.3s;"></div>
                </div>
                
                <div style="display:flex; justify-content:space-between; margin-bottom:12px; font-size:15px;">
                    <span style="color:var(--text-2); font-weight: 600;">Cooling Output Load</span>
                    <span style="font-family:'IBM Plex Mono'; color:var(--text-1); font-weight:bold; font-size: 18px;">${p.output.toFixed(1)} kW</span>
                </div>
                <div style="height:8px; background:var(--bg-base); border-radius:4px; border:1px solid var(--border); overflow:hidden;">
                    <div style="height:100%; background:${toneColor}; width:${Math.min((p.output/250)*100, 100)}%; transition: width 0.3s;"></div>
                </div>
            </div>
        </div>`;
    });
    
    html += `</div>`;
    el.innerHTML = html;
}

// Modal Controller
function openAssetModal(type, brand, model, specs) {
    const modal = document.getElementById('asset-modal');
    const title = document.getElementById('asset-modal-title');
    const img = document.getElementById('asset-modal-img');
    const specBox = document.getElementById('asset-modal-specs');
    
    title.textContent = model;
    
    if (type === 'server') {
        img.src = 'assets/server_2u.png';
    } else {
        img.src = 'assets/switch_1u.png';
    }
    
    specBox.innerHTML = `<strong>Type:</strong> <span style="color:var(--info)">${type.toUpperCase()}</span><br>
                         <strong>Brand:</strong> ${brand}<br>
                         <strong>Model:</strong> ${model}<br>
                         <strong>Specs:</strong> ${specs}`;
    
    modal.style.display = 'flex';
}

function closeAssetModal() {
    document.getElementById('asset-modal').style.display = 'none';
}

let activeInvRack = null;

function renderElevation(rack) {
    if (!rack) return `<div style="display:flex; height:100%; align-items:center; justify-content:center; color:var(--text-3); font-size:12px;">Select a rack from the floorplan</div>`;
    
    const seed = rack.id.charCodeAt(0) + rack.id.charCodeAt(1)*2 + rack.id.charCodeAt(4)*3;
    let html = '';
    let occupiedU = 0;
    
    // 42U slots
    for (let u = 42; u >= 1; u--) { // Standard industry view is top-down (42 down to 1)
        let content = '';
        
        if (u === 41 || u === 42) {
            content = `<div class="u-device switch" onclick="openAssetModal('switch', 'Cisco', 'Nexus 3048', '48x 1G / 4x 10G SFP+')">ToR Switch</div>`;
            occupiedU++;
        } else if (u % 4 === 0 && ((u + seed) % 3 === 0) && u < 38) {
            content = `<div class="u-device server" onclick="openAssetModal('server', 'Quantum Systems', 'R-2400 DB Node', 'Dual Epyc, 512GB RAM, 4TB NVMe')">DB Node [2U]</div>`;
            html += `<div class="u-slot"><span>${u}</span>${content}</div>`;
            u--;
            html += `<div class="u-slot no-num">${u}</div>`;
            occupiedU += 2;
            continue;
        } else if (u % 3 === 0 && ((u + seed) % 2 === 0) && u < 38) {
            content = `<div class="u-device server" onclick="openAssetModal('server', 'Dell', 'PowerEdge R640', 'Dual Xeon, 256GB RAM, 1TB NVMe')">Compute Node [1U]</div>`;
            occupiedU++;
        }

        html += `<div class="u-slot"><span>${u}</span>${content}</div>`;
    }
    
    // Prefix with a summary card
    const summaryHeader = `
    <div style="display:flex; gap:12px; padding:15px; background:var(--bg-raised); border-bottom:1px solid var(--border-strong); margin-bottom:12px;">
        <div style="flex:1; text-align:center;">
            <div style="font-size:10px; color:var(--text-3); text-transform:uppercase;">Occupied</div>
            <div style="font-size:18px; font-weight:bold; color:var(--accent);">${occupiedU} U</div>
        </div>
        <div style="flex:1; text-align:center;">
            <div style="font-size:10px; color:var(--text-3); text-transform:uppercase;">Free Space</div>
            <div style="font-size:18px; font-weight:bold; color:var(--info);">${42 - occupiedU} U</div>
        </div>
        <div style="flex:1; text-align:center;">
            <div style="font-size:10px; color:var(--text-3); text-transform:uppercase;">Weight</div>
            <div style="font-size:18px; font-weight:bold; color:var(--text-1);">${(occupiedU * 8.5).toFixed(0)} kg</div>
        </div>
    </div>`;
    
    return summaryHeader + html;
}

function renderInventory() {
    const el = document.getElementById('inventory-content');
    if (!el) return;
    
    // First time init active rack to the first rack
    if (!activeInvRack && racks.length > 0) activeInvRack = racks[0];

    // Build floorplan identical to heatmap but just structural
    let floorplanHtml = '';
    racks.forEach(r => {
        const isActive = activeInvRack && r.id === activeInvRack.id;
        floorplanHtml += `<div class="inv-rack ${isActive ? 'active' : ''}" 
            style="left:${r.cx - 24}px; top:${r.cy - 12}px; width:48px; height:24px;"
            onclick="activeInvRack = racks.find(x => x.id === '${r.id}'); renderInventory();">
            ${r.id.replace('3.0', '')}
        </div>`;
    });

    el.innerHTML = `
    <div class="inv-container">
        <!-- Floorplan Map -->
        <div class="inv-floorplan" style="cursor:grab;">
            <div class="inv-floorplan-wrapper" style="transform-origin:0 0; transition: transform 0.1s ease-out; will-change: transform;">
                <div class="inv-aisle-label cold" style="top:50px;">COLD AISLE AREA</div>
                <div class="inv-aisle-label hot" style="top:190px;">HOT AISLE AREA (EXHAUST)</div>
                <div class="inv-aisle-label cold" style="bottom:60px;">COLD AISLE AREA</div>
                
                <h3 style="position:absolute; top:12px; left:12px; font-size:12px; z-index:10; background:rgba(0,0,0,0.4); padding:4px 10px; border-radius:4px; color:var(--text-3); border:1px solid var(--border);">
                    DC01 GANDUL - POSITION SELECTOR
                </h3>
                ${floorplanHtml}
            </div>
            
            <!-- Context Control Buttons for Inventory -->
            <div class="map-controls">
                <button class="mctrl-btn" onclick="zoomInv(1)" title="Zoom In">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                </button>
                <button class="mctrl-btn" onclick="zoomInv(-1)" title="Zoom Out">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                </button>
            </div>
        </div>
        
        <!-- Elevation Panel -->
        <div class="inv-elevation-panel">
            <div class="inv-elevation-header">
                Rack ID: <span>${activeInvRack ? activeInvRack.id : 'None'}</span>
            </div>
            <div class="inv-elevation-body">
                ${renderElevation(activeInvRack)}
            </div>
        </div>
    </div>`;

    // Re-initialize Zoom/Pan listeners for the newly injected DOM
    const iv = document.querySelector('.inv-floorplan');
    const setup = (viewport, state, updateFn) => {
        viewport.onwheel = e => {
            e.preventDefault();
            const delta = e.deltaY > 0 ? -0.1 : 0.1;
            const newScale = Math.min(Math.max(0.4, state.scale + delta), 4.0);
            const rect = viewport.getBoundingClientRect();
            const mx = e.clientX - rect.left, my = e.clientY - rect.top;
            const wx = (mx - state.x) / state.scale, wy = (my - state.y) / state.scale;
            state.x = mx - wx * newScale; state.y = my - wy * newScale;
            state.scale = newScale; updateFn();
        };
        viewport.onmousedown = e => {
            if (e.button !== 0) return;
            state.isDragging = true;
            state.startX = e.clientX - state.x;
            state.startY = e.clientY - state.y;
            viewport.style.cursor = 'grabbing';
        };
    };
    if (iv) {
        setup(iv, inventoryMapState, updateInvTransform);
        updateInvTransform();
    }
}

window.zoomInv = function(dir) {
    const viewport = document.querySelector('.inv-floorplan');
    if (!viewport) return;
    const delta = dir > 0 ? 0.2 : -0.2;
    const newScale = Math.min(Math.max(0.4, inventoryMapState.scale + delta), 4.0);
    const rect = viewport.getBoundingClientRect();
    const mx = rect.width / 2, my = rect.height / 2;
    const wx = (mx - inventoryMapState.x) / inventoryMapState.scale;
    const wy = (my - inventoryMapState.y) / inventoryMapState.scale;
    inventoryMapState.x = mx - wx * newScale;
    inventoryMapState.y = my - wy * newScale;
    inventoryMapState.scale = newScale;
    updateInvTransform();
};


function renderNetwork() {
    const el = document.getElementById('network-content');
    if (!el) return;

    // Simulate Live Bandwidth and Traffic metrics (Stable Sine Waves for Tier 3 network)
    const t = Date.now() / 20000;
    const bw1 = (14.2 + Math.sin(t) * 1.5 + (Math.random() * 0.1)).toFixed(1); 
    const bw2 = (1.1 + Math.random() * 0.05).toFixed(1);
    const bw3 = (450 + Math.sin(t+1) * 30 + (Math.random()*5)).toFixed(0); 
    const bw4 = (480 + Math.sin(t+2) * 40 + (Math.random()*5)).toFixed(0); 
    const errRate = "0"; // Zero packet drop on Tier 3 fabric

    el.innerHTML = `
    <div class="data-card" style="border:1px solid var(--border-strong); border-radius:8px; background:var(--bg-surface); padding:24px; overflow:hidden;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
            <div>
                <h3 style="font-size:16px;">Out-of-Band (OOB) Telemetry Topology</h3>
                <div style="font-size:12px; color:var(--text-3); margin-top:4px;">192.168.3.0/24 Air-Gapped Network Segment</div>
            </div>
            <div style="padding:6px 12px; background:rgba(0, 200, 150, 0.1); border:1px solid var(--accent); border-radius:12px; color:var(--accent); font-size:11px; font-weight:bold; letter-spacing:1px; font-family:'IBM Plex Mono';">
                PING: 1ms
            </div>
        </div>
        
        <div style="width:100%; overflow-x:auto; background:var(--bg-base); border-radius:8px; border:1px solid var(--border);">
            <svg viewBox="0 0 1000 500" style="min-width:800px; width:100%; height:auto; font-family:'IBM Plex Mono', monospace;">
                <defs>
                    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
                        <feGaussianBlur stdDeviation="4" result="blur" />
                        <feComposite in="SourceGraphic" in2="blur" operator="over" />
                    </filter>
                    <linearGradient id="linkGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stop-color="var(--info)" />
                        <stop offset="100%" stop-color="var(--accent)" />
                    </linearGradient>
                </defs>
                
                <!-- BACKGROUND GRID -->
                <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                    <path d="M 40 0 L 0 0 0 40" fill="none" stroke="var(--border)" stroke-width="0.5"/>
                </pattern>
                <rect width="1000" height="500" fill="url(#grid)" />

                <!-- == LINES / LINKS == -->
                <!-- Core to Aggregation -->
                <path d="M 500 100 L 500 240" stroke="url(#linkGrad)" stroke-width="4" fill="none" />
                <!-- Animated Traffic Line 1 -->
                <path d="M 500 100 L 500 240" stroke="#FFF" stroke-width="2" stroke-dasharray="8,8" fill="none" opacity="0.6">
                    <animate attributeName="stroke-dashoffset" from="32" to="0" dur="0.8s" repeatCount="indefinite" />
                </path>
                
                <!-- Agg to Devices -->
                <!-- to CAC-A -->
                <path d="M 480 300 C 480 340, 200 350, 200 400" stroke="var(--accent)" stroke-width="2" fill="none" />
                <path d="M 480 300 C 480 340, 200 350, 200 400" stroke="#FFF" stroke-width="1.5" stroke-dasharray="6,6" fill="none" opacity="0.4">
                    <animate attributeName="stroke-dashoffset" from="24" to="0" dur="1s" repeatCount="indefinite" />
                </path>

                <!-- to CAC-B -->
                <path d="M 500 300 L 500 400" stroke="var(--accent)" stroke-width="2" fill="none" />
                <path d="M 500 300 L 500 400" stroke="#FFF" stroke-width="1.5" stroke-dasharray="6,6" fill="none" opacity="0.4">
                    <animate attributeName="stroke-dashoffset" from="24" to="0" dur="1s" repeatCount="indefinite" />
                </path>

                <!-- to PACs -->
                <path d="M 520 300 C 520 340, 800 350, 800 400" stroke="var(--accent)" stroke-width="2" fill="none" />
                <path d="M 520 300 C 520 340, 800 350, 800 400" stroke="#FFF" stroke-width="1.5" stroke-dasharray="6,6" fill="none" opacity="0.4">
                    <animate attributeName="stroke-dashoffset" from="24" to="0" dur="1s" repeatCount="indefinite" />
                </path>

                <!-- == LABELS ON LINES == -->
                <rect x="435" y="150" width="130" height="26" rx="4" fill="var(--bg-surface)" stroke="var(--border)" />
                <text x="500" y="167" fill="var(--info)" font-size="12" text-anchor="middle" font-weight="bold">${bw1} Gbps</text>

                <rect x="230" y="345" width="80" height="20" rx="4" fill="var(--bg-surface)" stroke="var(--border)" />
                <text x="270" y="359" fill="var(--text-1)" font-size="10" text-anchor="middle">${bw3} Mbps</text>

                <rect x="520" y="340" width="80" height="20" rx="4" fill="var(--bg-surface)" stroke="var(--border)" />
                <text x="560" y="354" fill="var(--text-1)" font-size="10" text-anchor="middle">${bw4} Mbps</text>


                <!-- == NODES == -->
                <!-- Node 1: OOB Gateway / Core -->
                <g transform="translate(410, 30)">
                    <rect width="180" height="70" rx="6" fill="var(--bg-raised)" stroke="var(--info)" stroke-width="2" />
                    <!-- Status Dot -->
                    <circle cx="20" cy="35" r="5" fill="var(--info)" filter="url(#glow)" />
                    <!-- Icon placeholder -->
                    <rect x="40" y="15" width="24" height="40" rx="2" fill="var(--bg-base)" stroke="var(--info)" />
                    <line x1="45" y1="25" x2="59" y2="25" stroke="var(--info)" />
                    <line x1="45" y1="45" x2="59" y2="45" stroke="var(--info)" />
                    
                    <text x="75" y="32" fill="var(--text-1)" font-size="14" font-family="Barlow" font-weight="bold">OOB Gateway</text>
                    <text x="75" y="48" fill="var(--text-3)" font-size="11">Cisco ASA (FW)</text>
                </g>

                <!-- Node 2: Aggregation Switch -->
                <g transform="translate(410, 240)">
                    <rect width="180" height="60" rx="6" fill="var(--bg-raised)" stroke="var(--accent)" stroke-width="2" />
                    <circle cx="20" cy="30" r="5" fill="var(--accent)" filter="url(#glow)" />
                    
                    <text x="40" y="28" fill="var(--text-1)" font-size="13" font-family="Barlow" font-weight="bold">OOB Aggregator</text>
                    <text x="40" y="44" fill="var(--text-2)" font-size="10">Nexus 3048 (48x1G)</text>
                    <text x="170" y="44" fill="var(--info)" font-size="10" text-anchor="end">Err:${errRate}</text>
                </g>

                <!-- Access Level -->
                <!-- CAC-A -->
                <g transform="translate(120, 400)">
                    <rect width="160" height="60" rx="6" fill="var(--bg-raised)" stroke="var(--border)" stroke-width="1" />
                    <circle cx="20" cy="30" r="5" fill="var(--accent)" />
                    <text x="40" y="28" fill="var(--text-1)" font-size="13" font-family="Barlow" font-weight="bold">Smart PDUs</text>
                    <text x="40" y="44" fill="var(--text-3)" font-size="10">CAC-A (38 Connects)</text>
                </g>

                <!-- CAC-B -->
                <g transform="translate(420, 400)">
                    <rect width="160" height="60" rx="6" fill="var(--bg-raised)" stroke="var(--border)" stroke-width="1" />
                    <circle cx="20" cy="30" r="5" fill="var(--accent)" filter="url(#glow)"/>
                    <text x="40" y="28" fill="var(--text-1)" font-size="13" font-family="Barlow" font-weight="bold">Smart PDUs</text>
                    <text x="40" y="44" fill="var(--text-3)" font-size="10">CAC-B (37 Connects)</text>
                </g>

                <!-- Cooling/PAC -->
                <g transform="translate(720, 400)">
                    <rect width="160" height="60" rx="6" fill="var(--bg-raised)" stroke="var(--border)" stroke-width="1" />
                    <circle cx="20" cy="30" r="5" fill="var(--accent)" />
                    <text x="40" y="28" fill="var(--text-1)" font-size="13" font-family="Barlow" font-weight="bold">PAC & Env Sense</text>
                    <text x="40" y="44" fill="var(--text-3)" font-size="10">Modbus/SNMP Gate</text>
                </g>

            </svg>
        </div>
    </div>
    `;
}

function renderAudit() {
    const el = document.getElementById('audit-content');
    if (!el) return;
    let html = `<div class="data-card" style="border:1px solid var(--border-strong); border-radius:8px; overflow:hidden;">
        <div class="dc-head" style="font-size: 14px; padding: 14px 18px; border-bottom: 1px solid var(--border-strong); background: var(--bg-surface); font-weight:600;">System Administrative Events</div>
        <table class="data-table" style="width:100%; border-collapse:collapse; font-size:13px; text-align:left;">
            <thead style="background:var(--bg-base); text-transform:uppercase; font-size:11px; color:var(--text-2); border-bottom:1px solid var(--border-strong);">
                <tr><th style="padding:12px 18px;">Timestamp</th><th style="padding:12px 18px;">User Identity</th><th style="padding:12px 18px;">Action / Transaction</th><th style="padding:12px 18px;">Source IP Address</th></tr>
            </thead><tbody>`;
    const logs = [
        {u:'BMS_System', a:'Security door "DC01-Main" opened by RFID [ID: 9942]', ip:'10.14.20.1'},
        {u:'dc_admin', a:'PDU A/B threshold modified for Rack 3.01D', ip:'10.14.20.66'},
        {u:'System', a:'Automated InfluxDB retention policy cleanup completed', ip:'localhost'},
        {u:'Telegraf', a:'High SNMP latency (450ms) detected on subnet 192.168.3.x', ip:'192.168.3.10'},
        {u:'dc_admin', a:'Requested manual override on PAC-3.1 fan speed', ip:'10.14.20.66'},
        {u:'Network_Bot', a:'ToR Switch "Nexus-A01" link aggregation (LACP) state: UP', ip:'192.168.3.50'},
        {u:'System', a:'Telegraf configuration reloaded successfully', ip:'localhost'},
        {u:'sec_ops', a:'Failed SSH login attempt from unauthorized subnet', ip:'172.16.4.15'}
    ];
    logs.forEach((l, i) => {
        const d = new Date(Date.now() - (i * 2400000 + Math.random()*100000));
        html += `<tr style="border-bottom:1px solid var(--border);">
            <td style="padding:13px 18px; font-family:'IBM Plex Mono'; color:var(--text-3); font-size:12px;">${d.toLocaleDateString()} ${d.toLocaleTimeString()}</td>
            <td style="padding:13px 18px; font-weight:600; font-family:'IBM Plex Mono';">${l.u}</td>
            <td style="padding:13px 18px;">${l.a}</td>
            <td style="padding:13px 18px; font-family:'IBM Plex Mono'; color:var(--text-3); font-size:12px;">${l.ip}</td>
        </tr>`;
    });
    html += `</tbody></table></div>`;
    el.innerHTML = html;
}

async function renderSettings() {
    const el = document.getElementById('settings-content');
    if (!el) return;
    
    // We already added the static HTML structure in index.html, so we only fetch and bind
    const snmpInput = document.getElementById('cfg-snmp-community');
    const pduInput = document.getElementById('cfg-pdu-ips');
    const btnSave = document.getElementById('btn-save-settings');
    const pacInput = document.getElementById('cfg-pac-ips');
    const upsInput = document.getElementById('cfg-ups-ips');
    const statusMsg = document.getElementById('cfg-status-msg');

    if (!snmpInput || !pduInput || !btnSave) return;

    if (!snmpInput.value) {
        try {
            const res = await fetch('/api/settings/telegraf');
            if (res.ok) {
                const data = await res.json();
                snmpInput.value = data.snmp_community || 'public';
                
                if (data.pdu_mapping) {
                    pduInput.value = Object.entries(data.pdu_mapping).map(([k,v]) => `${k}\t${v}`).join('\n');
                }
                if (data.pac_mapping && pacInput) {
                    pacInput.value = Object.entries(data.pac_mapping).map(([k,v]) => `${k}\t${v}`).join('\n');
                }
                if (data.ups_mapping && upsInput) {
                    upsInput.value = Object.entries(data.ups_mapping).map(([k,v]) => `${k}\t${v}`).join('\n');
                }
            }
        } catch (e) {
            console.error("Failed to load settings from API", e);
        }
    }

    btnSave.onclick = async () => {
        btnSave.disabled = true;
        btnSave.textContent = "Restarting...";
        btnSave.style.opacity = '0.7';

        const parseMapping = (val) => {
            const map = {};
            val.split('\n').forEach(line => {
                // Support both '=' and tab separated keys from copy-pasting excel
                line = line.replace('\t', '=').trim();
                let sepIdx = line.lastIndexOf('=');
                if (sepIdx !== -1) {
                    // For Excel copy paste: UPS 4.1 Electro   192.168.3.24
                    // Wait, sometimes Excel pastes with tabs without an =
                    // Let's use regex or split by \t or = if possible
                }
                if (line.includes('=')) {
                    const [k, ...vParts] = line.split('=');
                    const v = vParts.join('=');
                    if (k.trim() && v.trim()) map[k.trim()] = v.trim();
                } else if (line.includes('\t')) {
                    const parts = line.split('\t');
                    if(parts.length >= 2) {
                        const v = parts.pop();
                        const k = parts.join(' ');
                        map[k.trim()] = v.trim();
                    }
                } else if (line.match(/\s+192/)) {
                     const parts = line.split(/\s+(?=192)/);
                     if(parts.length == 2) {
                         map[parts[0].trim()] = parts[1].trim();
                     }
                }
            });
            return map;
        };

        const pduMapping = parseMapping(pduInput.value);
        const pacMapping = pacInput ? parseMapping(pacInput.value) : {};
        const upsMapping = upsInput ? parseMapping(upsInput.value) : {};
        
        try {
            const res = await fetch('/api/settings/telegraf', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    snmp_community: snmpInput.value,
                    pdu_mapping: pduMapping,
                    pac_mapping: pacMapping,
                    ups_mapping: upsMapping
                })
            });

            if (res.ok) {
                statusMsg.textContent = "Saved & Restarted!";
                statusMsg.style.color = "var(--ok)";
            } else {
                statusMsg.textContent = "Error saving settings";
                statusMsg.style.color = "var(--danger)";
            }
        } catch(e) {
            statusMsg.textContent = "Network Error";
            statusMsg.style.color = "var(--danger)";
        }

        statusMsg.style.opacity = '1';
        btnSave.textContent = "Save & Restart Telegraf";
        btnSave.disabled = false;
        btnSave.style.opacity = '1';

        setTimeout(() => {
            statusMsg.style.opacity = '0';
        }, 3000);
    };
}

// ── BOOT ──────────────────────────────────────────
setTimeout(() => {
    buildRacks();
    updateData();
    setInterval(updateData, 1500);
}, 80);
