const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const PORT = 3000;
const WS_PORT = 8080;

const deviceTypes = [
  { type: 'gateway', label: '网关', baseBandwidth: 500, color: '#00d4ff'
},
  { type: 'sensor', label: '传感器', baseBandwidth: 50, color: '#7cff7c'
},
  { type: 'camera', label: '摄像头', baseBandwidth: 300, color: '#ff7c7c'
},
  { type: 'server', label: '服务器', baseBandwidth: 800, color: '#ffcc00'
},
  { type: 'switch', label: '交换机', baseBandwidth: 600, color: '#c084fc'
}
];

const protocols = ['TCP', 'UDP', 'HTTP', 'MQTT', 'CoAP'];

function generateDevices() {
  const devices = [];
  const deviceCount = 18;

  for (let i = 0; i < deviceCount; i++) {
    const typeInfo = deviceTypes[Math.floor(Math.random() * deviceTypes.length)];
    const ip = `192.168.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
    devices.push({
      id: `device-${i}`,
      name: `${typeInfo.label}-${i + 1}`,
      type: typeInfo.type,
      ip: ip,
      baseBandwidth: typeInfo.baseBandwidth,
      color: typeInfo.color
    });
  }
  return devices;
}

function generateInitialLinks(devices) {
  const links = [];
  const gatewayIds = devices.filter(d => d.type === 'gateway' || d.type === 'switch').map(d => d.id);

  devices.forEach(device => {
    if (device.type !== 'gateway' && device.type !== 'switch') {
      const targetId = gatewayIds[Math.floor(Math.random() * gatewayIds.length)];
      if (device.id !== targetId) {
        const sourceId = device.id < targetId ? device.id : targetId;
        const destId = device.id < targetId ? targetId : device.id;
        links.push({
          source: sourceId,
          target: destId,
          protocol: protocols[Math.floor(Math.random() * protocols.length)],
          forwardBandwidth: 0,
          backwardBandwidth: 0,
          currentBandwidth: 0,
          packetLoss: 0
        });
      }
    }
  });

  for (let i = 0; i < 5; i++) {
    const idx1 = Math.floor(Math.random() * devices.length);
    const idx2 = Math.floor(Math.random() * devices.length);
    if (idx1 !== idx2) {
      const sourceId = devices[idx1].id < devices[idx2].id ? devices[idx1].id : devices[idx2].id;
      const destId = devices[idx1].id < devices[idx2].id ? devices[idx2].id : devices[idx1].id;
      const exists = links.some(l => l.source === sourceId && l.target === destId);
      if (!exists) {
        links.push({
          source: sourceId,
          target: destId,
          protocol: protocols[Math.floor(Math.random() * protocols.length)],
          forwardBandwidth: 0,
          backwardBandwidth: 0,
          currentBandwidth: 0,
          packetLoss: 0
        });
      }
    }
  }

  return links;
}

class TrafficSimulator {
  constructor(devices, links) {
    this.devices = devices;
    this.links = links;
    this.bandwidthHistory = [];
    this.startTime = Date.now();
    this.linkStates = new Map();
    this.linkHistories = new Map();
    this.anomalies = [];
    this.anomalyIdCounter = 0;
    this.deviceAnomalies = new Map();

    links.forEach(link => {
      const key = `${link.source}-${link.target}`;
      const srcDev = devices.find(d => d.id === link.source);
      const tgtDev = devices.find(d => d.id === link.target);
      const baseBw = Math.min(srcDev.baseBandwidth, tgtDev.baseBandwidth);

      const directionBias = Math.random();
      let forwardRatio, backwardRatio;
      if (srcDev.type === 'sensor' || srcDev.type === 'camera') {
        forwardRatio = 0.85 + Math.random() * 0.1;
        backwardRatio = 0.05 + Math.random() * 0.1;
      } else if (tgtDev.type === 'server') {
        forwardRatio = 0.3 + Math.random() * 0.2;
        backwardRatio = 0.6 + Math.random() * 0.3;
      } else {
        forwardRatio = 0.4 + Math.random() * 0.2;
        backwardRatio = 0.4 + Math.random() * 0.2;
      }

      this.linkStates.set(key, {
        baseBandwidth: baseBw,
        forwardPhase: Math.random() * Math.PI * 2,
        backwardPhase: Math.random() * Math.PI * 2,
        forwardTrend: forwardRatio,
        backwardTrend: backwardRatio,
        burstChance: 0.02,
        burstMagnitude: 2.5,
        burstRemaining: 0,
        noiseLevel: 0.15,
        packetLossBase: 0.005,
        anomalyCooldown: 0,
        directionLocked: Math.random() < 0.3
      });

      this.linkHistories.set(key, []);
    });

    devices.forEach(d => {
      this.deviceAnomalies.set(d.id, { active: false, anomalyType: null, startTime: 0 });
    });

    for (let i = 600; i >= 0; i--) {
      const timestamp = Date.now() - i * 1000;
      const simulatedBw = this.calculateTotalBandwidthAtTime(timestamp);
      this.bandwidthHistory.push({
        time: timestamp,
        bandwidth: simulatedBw
      });
    }
  }

  getHourOfDay(timestamp) {
    const date = new Date(timestamp);
    return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  }

  getDiurnalFactor(hour) {
    const peak1 = 10;
    const peak2 = 15;
    const peak3 = 20;
    const nightMin = 3;

    const gaussian = (x, mean, std) => {
      return Math.exp(-0.5 * Math.pow((x - mean) / std, 2));
    };

    const morningPeak = gaussian(hour, peak1, 2);
    const afternoonPeak = gaussian(hour, peak2, 3);
    const eveningPeak = gaussian(hour, peak3, 2.5);
    const nightValley = gaussian(hour, nightMin, 2);

    const total = morningPeak * 0.8 + afternoonPeak * 1.0 + eveningPeak * 0.9 - nightValley * 0.3;
    return Math.max(0.2, Math.min(1.2, 0.5 + total * 0.8));
  }

  calculateTotalBandwidthAtTime(timestamp) {
    const hour = this.getHourOfDay(timestamp);
    const diurnal = this.getDiurnalFactor(hour);
    const baseTotal = 3000;
    const noise = Math.sin(timestamp / 50000) * 0.1 +
                  Math.sin(timestamp / 17000) * 0.05 +
                  (Math.random() - 0.5) * 0.1;
    return baseTotal * diurnal * (1 + noise);
  }

  update() {
    const now = Date.now();
    const hour = this.getHourOfDay(now);
    const diurnalFactor = this.getDiurnalFactor(hour);

    let totalBandwidth = 0;
    const newAnomalies = [];

    this.links.forEach(link => {
      const key = `${link.source}-${link.target}`;
      const state = this.linkStates.get(key);
      const history = this.linkHistories.get(key);

      if (!state) return;

      if (state.burstRemaining > 0) {
        state.burstRemaining--;
      } else if (Math.random() < state.burstChance) {
        state.burstRemaining = Math.floor(Math.random() * 8) + 3;
      }

      const burstMultiplier = state.burstRemaining > 0 ? state.burstMagnitude : 1;

      state.forwardPhase += (Math.random() - 0.5) * 0.3;
      state.backwardPhase += (Math.random() - 0.5) * 0.25;

      const forwardWave = Math.sin(state.forwardPhase) * 0.3 +
                         Math.sin(state.forwardPhase * 2.3) * 0.2 +
                         Math.cos(state.forwardPhase * 0.7) * 0.15;
      const backwardWave = Math.sin(state.backwardPhase) * 0.25 +
                          Math.sin(state.backwardPhase * 2.1) * 0.18 +
                          Math.cos(state.backwardPhase * 0.6) * 0.12;

      const forwardNoise = (Math.random() - 0.5) * state.noiseLevel;
      const backwardNoise = (Math.random() - 0.5) * state.noiseLevel * 0.8;

      let forwardBw = state.baseBandwidth * state.forwardTrend * diurnalFactor *
                      (1 + forwardWave + forwardNoise) * burstMultiplier;
      let backwardBw = state.baseBandwidth * state.backwardTrend * diurnalFactor *
                       (1 + backwardWave + backwardNoise);

      if (state.directionLocked && Math.random() < 0.98) {
        if (state.forwardTrend > state.backwardTrend) {
          backwardBw = Math.min(backwardBw, forwardBw * 0.1);
        } else {
          forwardBw = Math.min(forwardBw, backwardBw * 0.1);
        }
      }

      forwardBw = Math.max(2, Math.min(state.baseBandwidth * 3, forwardBw));
      backwardBw = Math.max(1, Math.min(state.baseBandwidth * 3, backwardBw));

      const maxBw = state.baseBandwidth * 3;
      const totalUtil = (forwardBw + backwardBw) / (maxBw * 2);
      let packetLoss = state.packetLossBase * Math.pow(totalUtil, 3) * 100;
      packetLoss += Math.random() * 0.3;
      packetLoss = Math.max(0, Math.min(15, packetLoss));

      link.forwardBandwidth = Math.round(forwardBw * 100) / 100;
      link.backwardBandwidth = Math.round(backwardBw * 100) / 100;
      link.currentBandwidth = Math.round((forwardBw + backwardBw) * 100) / 100;
      link.packetLoss = Math.round(packetLoss * 100) / 100;

      totalBandwidth += forwardBw + backwardBw;

      history.push({
        time: now,
        forward: forwardBw,
        backward: backwardBw,
        total: forwardBw + backwardBw,
        packetLoss: link.packetLoss
      });
      if (history.length > 60) {
        history.shift();
      }

      if (state.anomalyCooldown > 0) {
        state.anomalyCooldown--;
      } else if (history.length >= 10) {
        const anomaly = this.detectAnomaly(link, history, state, key);
        if (anomaly) {
          newAnomalies.push(anomaly);
          state.anomalyCooldown = 30;
        }
      }
    });

    newAnomalies.forEach(a => this.anomalies.push(a));
    if (this.anomalies.length > 50) {
      this.anomalies = this.anomalies.slice(-50);
    }

    this.anomalies.forEach(a => {
      if (a.endTime === null && now - a.startTime > 120000) {
        a.endTime = now;
        a.status = 'resolved';
        const devState = this.deviceAnomalies.get(a.deviceId);
        if (devState) {
          devState.active = false;
        }
      }
    });

    const latestTotal = Math.round(totalBandwidth * 100) / 100;

    this.bandwidthHistory.push({
      time: now,
      bandwidth: latestTotal
    });

    if (this.bandwidthHistory.length > 600) {
      this.bandwidthHistory.shift();
    }

    const activeAnomalies = this.anomalies.filter(a => a.status === 'active');

    return {
      devices: this.devices,
      links: this.links.map(l => ({
        source: l.source,
        target: l.target,
        protocol: l.protocol,
        bandwidth: l.currentBandwidth,
        forwardBandwidth: l.forwardBandwidth,
        backwardBandwidth: l.backwardBandwidth,
        packetLoss: l.packetLoss
      })),
      totalBandwidth: latestTotal,
      bandwidthHistory: this.bandwidthHistory.slice(-600),
      anomalies: activeAnomalies,
      timestamp: now
    };
  }

  detectAnomaly(link, history, state, key) {
    const recent = history.slice(-10);
    const older = history.slice(-30, -10);

    const recentAvg = recent.reduce((s, h) => s + h.total, 0) / recent.length;
    const olderAvg = older.length > 0 ?
      older.reduce((s, h) => s + h.total, 0) / older.length : recentAvg;

    const recentMax = Math.max(...recent.map(h => h.total));
    const olderMax = older.length > 0 ?
      Math.max(...older.map(h => h.total)) : recentMax;

    const recentPacketLossAvg = recent.reduce((s, h) => s + h.packetLoss, 0) / recent.length;
    const olderPacketLossAvg = older.length > 0 ?
      older.reduce((s, h) => s + h.packetLoss, 0) / older.length : recentPacketLossAvg;

    const recentForwardAvg = recent.reduce((s, h) => s + h.forward, 0) / recent.length;
    const recentBackwardAvg = recent.reduce((s, h) => s + h.backward, 0) / recent.length;
    const olderForwardAvg = older.length > 0 ?
      older.reduce((s, h) => s + h.forward, 0) / older.length : recentForwardAvg;
    const olderBackwardAvg = older.length > 0 ?
      older.reduce((s, h) => s + h.backward, 0) / older.length : recentBackwardAvg;

    const srcDev = this.devices.find(d => d.id === link.source);
    const tgtDev = this.devices.find(d => d.id === link.target);

    const anomalyType = this.classifyAnomaly(
      recentAvg, olderAvg, recentMax, olderMax,
      recentPacketLossAvg, olderPacketLossAvg,
      recentForwardAvg, recentBackwardAvg, olderForwardAvg, olderBackwardAvg,
      state.baseBandwidth
    );

    if (anomalyType) {
      const affectedDevice = recentForwardAvg > recentBackwardAvg ? link.source : link.target;
      const otherDevice = affectedDevice === link.source ? link.target : link.source;

      if (!this.deviceAnomalies.has(affectedDevice)) {
        this.deviceAnomalies.set(affectedDevice, { active: false, anomalyType: null, startTime: 0 });
      }

      const devState = this.deviceAnomalies.get(affectedDevice);
      if (!devState.active) {
        devState.active = true;
        devState.anomalyType = anomalyType;
        devState.startTime = Date.now();
      }

      return {
        id: ++this.anomalyIdCounter,
        type: anomalyType.type,
        severity: anomalyType.severity,
        description: anomalyType.description,
        deviceId: affectedDevice,
        deviceName: this.devices.find(d => d.id === affectedDevice)?.name || affectedDevice,
        peerDevice: otherDevice,
        peerDeviceName: this.devices.find(d => d.id === otherDevice)?.name || otherDevice,
        linkKey: key,
        startTime: Date.now(),
        endTime: null,
        status: 'active',
        details: {
          bandwidthIncrease: olderAvg > 0 ? ((recentAvg - olderAvg) / olderAvg * 100).toFixed(1) : 0,
          currentBandwidth: recentAvg.toFixed(2),
          packetLoss: recentPacketLossAvg.toFixed(2)
        }
      };
    }

    return null;
  }

  classifyAnomaly(recentAvg, olderAvg, recentMax, olderMax,
                  recentPL, olderPL,
                  recentFwd, recentBwd, olderFwd, olderBwd,
                  baseBw) {

    const bwRatio = olderAvg > 0 ? recentAvg / olderAvg : 1;
    const maxRatio = olderMax > 0 ? recentMax / olderMax : 1;
    const plRatio = olderPL > 0 ? recentPL / olderPL : 1;
    const fwdRatio = olderFwd > 0 ? recentFwd / olderFwd : 1;
    const bwdRatio = olderBwd > 0 ? recentBwd / olderBwd : 1;

    if (bwRatio > 4 || maxRatio > 5) {
      return {
        type: 'bandwidth_surge',
        severity: 'critical',
        description: '检测到带宽急剧激增，可能正在进行大规模数据外泄或DDoS攻击'
      };
    }

    if (bwRatio > 2.5 || maxRatio > 3.5) {
      return {
        type: 'bandwidth_spike',
        severity: 'warning',
        description: '带宽出现异常峰值，超出正常波动范围'
      };
    }

    if (recentPL > 8 && plRatio > 3) {
      return {
        type: 'packet_loss_surge',
        severity: 'critical',
        description: '丢包率急剧上升，网络可能正在遭受攻击或出现故障'
      };
    }

    if (recentPL > 5 && plRatio > 2) {
      return {
        type: 'high_packet_loss',
        severity: 'warning',
        description: '丢包率持续偏高，网络质量下降'
      };
    }

    const directionChange = (fwdRatio > 3 && bwdRatio < 0.5) || (bwdRatio > 3 && fwdRatio < 0.5);
    if (directionChange && recentAvg > baseBw * 0.5) {
      return {
        type: 'traffic_reversal',
        severity: 'warning',
        description: '流量方向发生异常反转，可能存在设备行为异常'
      };
    }

    if (fwdRatio > 10 && recentFwd > baseBw * 0.8) {
      return {
        type: 'data_exfiltration',
        severity: 'critical',
        description: '检测到大规模单向数据流出，疑似数据泄露'
      };
    }

    if (recentAvg < baseBw * 0.1 && olderAvg > baseBw * 0.3) {
      return {
        type: 'traffic_drop',
        severity: 'info',
        description: '流量突然中断，设备可能离线或停止工作'
      };
    }

    if (Math.random() < 0.003) {
      const anomalies = [
        { type: 'suspicious_scan', severity: 'info', description: '检测到可疑端口扫描行为' },
        { type: 'unusual_protocol', severity: 'info', description: '出现非标准协议流量' },
        { type: 'abnormal_connection', severity: 'warning', description: '异常连接模式检测' }
      ];
      return anomalies[Math.floor(Math.random() * anomalies.length)];
    }

    return null;
  }

  getState() {
    const activeAnomalies = this.anomalies.filter(a => a.status === 'active');
    return {
      devices: this.devices,
      links: this.links.map(l => ({
        source: l.source,
        target: l.target,
        protocol: l.protocol,
        bandwidth: l.currentBandwidth,
        forwardBandwidth: l.forwardBandwidth,
        backwardBandwidth: l.backwardBandwidth,
        packetLoss: l.packetLoss
      })),
      totalBandwidth: this.bandwidthHistory.length > 0 ?
        this.bandwidthHistory[this.bandwidthHistory.length - 1].bandwidth : 0,
      bandwidthHistory: this.bandwidthHistory.slice(-600),
      anomalies: activeAnomalies,
      timestamp: Date.now()
    };
  }
}

const server = http.createServer((req, res) => {
  let filePath = '.' + req.url;
  if (filePath === './') {
    filePath = './public/index.html';
  } else {
    filePath = './public' + req.url;
  }

  const extname = String(path.extname(filePath)).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml'
  };

  const contentType = mimeTypes[extname] || 'application/octet-stream';

  fs.readFile(filePath, (error, content) => {
    if (error) {
      if (error.code === 'ENOENT') {
        res.writeHead(404);
        res.end('File Not Found');
      } else {
        res.writeHead(500);
        res.end('Server Error: ' + error.code);
      }
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content, 'utf-8');
    }
  });
});

const wss = new WebSocket.Server({ port: WS_PORT });

const devices = generateDevices();
const links = generateInitialLinks(devices);
const simulator = new TrafficSimulator(devices, links);

wss.on('connection', (ws) => {
  console.log('New client connected');

  ws.send(JSON.stringify({
    type: 'init',
    data: simulator.getState()
  }));

  ws.on('close', () => {
    console.log('Client disconnected');
  });

  ws.on('error', (error) => {
    console.error('WebSocket error:', error);
  });
});

setInterval(() => {
  const data = simulator.update();
  const message = JSON.stringify({
    type: 'update',
    data: data
  });

  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}, 1000);

server.listen(PORT, () => {
  console.log(`HTTP server running at http://localhost:${PORT}`);
  console.log(`WebSocket server running at ws://localhost:${WS_PORT}`);
});
