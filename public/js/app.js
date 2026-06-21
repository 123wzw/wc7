const TOPO_WIDTH = 1200;
const TOPO_HEIGHT = 800;
const BW_WIDTH = 600;
const BW_HEIGHT = 300;
const BW_MARGIN = { top: 20, right: 30, bottom: 30, left: 50 };

let topologySvg, simulation;
let nodesData = [];
let linksData = [];
let linksMap = new Map();
let bandwidthHistory = [];
let bandwidthSvg, xScale, yScale, lineGenerator, areaGenerator;
let deviceMap = new Map();
let nodeElements, linkElements;
let activeAnomalies = [];
let anomalousDevices = new Set();
let displayedAlertIds = new Set();

const tooltip = document.getElementById('tooltip');

function init() {
  initTopologyChart();
  initBandwidthChart();
  connectWebSocket();
  updateCurrentTime();
  setInterval(updateCurrentTime, 1000);
}

function updateCurrentTime() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('zh-CN', { hour12: false });
  document.getElementById('current-time').textContent = timeStr;
}

function initTopologyChart() {
  topologySvg = d3.select('#topology-chart')
    .append('svg')
    .attr('width', '100%')
    .attr('height', '100%')
    .attr('viewBox', `0 0 ${TOPO_WIDTH} ${TOPO_HEIGHT}`)
    .attr('preserveAspectRatio', 'xMidYMid meet');

  const defs = topologySvg.append('defs');

  const gradient = defs.append('radialGradient')
    .attr('id', 'nodeGlow')
    .attr('cx', '50%')
    .attr('cy', '50%')
    .attr('r', '50%');
  gradient.append('stop').attr('offset', '0%').attr('stop-color', '#00d4ff').attr('stop-opacity', '0.3');
  gradient.append('stop').attr('offset', '100%').attr('stop-color', '#00d4ff').attr('stop-opacity', '0');

  defs.append('filter')
    .attr('id', 'alertPulse')
    .append('feGaussianBlur')
    .attr('stdDeviation', '4')
    .attr('result', 'blur');
  const merge = defs.select('#alertPulse').append('feMerge');
  merge.append('feMergeNode').attr('in', 'blur');
  merge.append('feMergeNode').attr('in', 'SourceGraphic');

  defs.append('marker')
    .attr('id', 'arrowForward')
    .attr('viewBox', '0 -5 10 10')
    .attr('refX', 24)
    .attr('refY', 0)
    .attr('markerWidth', 6)
    .attr('markerHeight', 6)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-5L10,0L0,5')
    .attr('fill', '#00d4ff');

  defs.append('marker')
    .attr('id', 'arrowBackward')
    .attr('viewBox', '0 -5 10 10')
    .attr('refX', 24)
    .attr('refY', 0)
    .attr('markerWidth', 6)
    .attr('markerHeight', 6)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-5L10,0L0,5')
    .attr('fill', '#f59e0b');

  defs.append('marker')
    .attr('id', 'arrowBidirectional')
    .attr('viewBox', '0 -5 10 10')
    .attr('refX', 24)
    .attr('refY', 0)
    .attr('markerWidth', 6)
    .attr('markerHeight', 6)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-5L10,0L0,5')
    .attr('fill', '#7cff7c');

  defs.append('marker')
    .attr('id', 'arrowStartForward')
    .attr('viewBox', '0 -5 10 10')
    .attr('refX', -14)
    .attr('refY', 0)
    .attr('markerWidth', 6)
    .attr('markerHeight', 6)
    .attr('orient', 'auto-start-reverse')
    .append('path')
    .attr('d', 'M10,-5L0,0L10,5')
    .attr('fill', '#00d4ff');

  topologySvg.append('g').attr('class', 'links-group');
  topologySvg.append('g').attr('class', 'nodes-group');
  topologySvg.append('g').attr('class', 'threat-halo-group');

  simulation = d3.forceSimulation()
    .force('link', d3.forceLink().id(d => d.id).distance(120))
    .force('charge', d3.forceManyBody().strength(-400))
    .force('center', d3.forceCenter(TOPO_WIDTH / 2, TOPO_HEIGHT / 2))
    .force('collision', d3.forceCollide().radius(40));
}

function updateTopology(devices, links) {
  deviceMap = new Map(devices.map(d => [d.id, d]));

  nodesData = devices.map(d => {
    const existing = nodesData.find(n => n.id === d.id);
    return { ...d, x: existing?.x, y: existing?.y, vx: existing?.vx, vy: existing?.vy };
  });

  linksData = links.map(l => {
    const key = `${l.source}-${l.target}`;
    const existing = linksMap.get(key);
    return {
      source: l.source,
      target: l.target,
      protocol: l.protocol,
      bandwidth: l.bandwidth,
      forwardBandwidth: l.forwardBandwidth,
      backwardBandwidth: l.backwardBandwidth,
      packetLoss: l.packetLoss,
      prevBandwidth: existing?.bandwidth || l.bandwidth
    };
  });

  linksMap = new Map(linksData.map(l => [`${l.source}-${l.target}`, l]));

  simulation.nodes(nodesData);
  simulation.force('link').links(linksData);

  renderLinks();
  renderNodes();
  updateNodeAlertStates();
  updateThreatHalos();
  simulation.alpha(0.3).restart();
}

function renderLinks() {
  const linksGroup = topologySvg.select('.links-group');
  const maxBw = Math.max(...linksData.map(d => d.bandwidth), 1);
  const maxSingleBw = Math.max(...linksData.map(d => Math.max(d.forwardBandwidth, d.backwardBandwidth)), 1);

  const link = linksGroup.selectAll('g.link-group')
    .data(linksData, d => `${d.source.id || d.source}-${d.target.id || d.target}`);

  const linkEnter = link.enter()
    .append('g')
    .attr('class', 'link-group');

  linkEnter.append('line')
    .attr('class', 'link-bg-forward')
    .attr('stroke', 'rgba(0, 212, 255, 0.08)')
    .attr('stroke-width', 1);

  linkEnter.append('line')
    .attr('class', 'link-bg-backward')
    .attr('stroke', 'rgba(245, 158, 11, 0.08)')
    .attr('stroke-width', 1);

  linkEnter.append('line')
    .attr('class', 'link-forward')
    .attr('stroke', '#00d4ff')
    .attr('stroke-opacity', 0.85)
    .attr('marker-end', 'url(#arrowForward)')
    .on('mouseover', function(event, d) {
      d3.select(this).attr('stroke-opacity', 1);
      showLinkTooltip(event, d);
    })
    .on('mousemove', function(event, d) {
      showLinkTooltip(event, d);
    })
    .on('mouseout', function() {
      d3.select(this).attr('stroke-opacity', 0.85);
      hideTooltip();
    });

  linkEnter.append('line')
    .attr('class', 'link-backward')
    .attr('stroke', '#f59e0b')
    .attr('stroke-opacity', 0.85)
    .attr('marker-end', 'url(#arrowBackward)')
    .on('mouseover', function(event, d) {
      d3.select(this).attr('stroke-opacity', 1);
      showLinkTooltip(event, d);
    })
    .on('mousemove', function(event, d) {
      showLinkTooltip(event, d);
    })
    .on('mouseout', function() {
      d3.select(this).attr('stroke-opacity', 0.85);
      hideTooltip();
    });

  link.exit().remove();

  linkElements = linksGroup.selectAll('g.link-group');

  linkElements.each(function(d) {
    const g = d3.select(this);
    const fwdBw = d.forwardBandwidth || 0;
    const bwdBw = d.backwardBandwidth || 0;
    const offset = 4;

    const fwdVisible = fwdBw > maxSingleBw * 0.03;
    const bwdVisible = bwdBw > maxSingleBw * 0.03;

    g.select('.link-forward')
      .attr('stroke-width', fwdVisible ? getBandwidthWidth(fwdBw, maxSingleBw) : 0)
      .attr('display', fwdVisible ? null : 'none');

    g.select('.link-backward')
      .attr('stroke-width', bwdVisible ? getBandwidthWidth(bwdBw, maxSingleBw) : 0)
      .attr('display', bwdVisible ? null : 'none');

    g.select('.link-bg-forward')
      .attr('stroke-width', fwdVisible ? Math.max(2, getBandwidthWidth(fwdBw, maxSingleBw) + 2) : 0)
      .attr('display', fwdVisible ? null : 'none');

    g.select('.link-bg-backward')
      .attr('stroke-width', bwdVisible ? Math.max(2, getBandwidthWidth(bwdBw, maxSingleBw) + 2) : 0)
      .attr('display', bwdVisible ? null : 'none');
  });
}

function getLinkOffset(d, direction) {
  const fwdBw = d.forwardBandwidth || 0;
  const bwdBw = d.backwardBandwidth || 0;
  const bothVisible = fwdBw > 0 && bwdBw > 0;
  const offset = bothVisible ? 4 : 0;
  return direction === 'forward' ? offset : -offset;
}

function updateLinkPositions() {
  if (!linkElements) return;

  linkElements.each(function(d) {
    const g = d3.select(this);
    const src = d.source;
    const tgt = d.target;
    const sx = src.x || 0, sy = src.y || 0;
    const tx = tgt.x || 0, ty = tgt.y || 0;

    const dx = tx - sx;
    const dy = ty - sy;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;

    const fwdOffset = getLinkOffset(d, 'forward');
    const bwdOffset = getLinkOffset(d, 'backward');

    g.select('.link-forward, .link-bg-forward')
      .attr('x1', sx + nx * fwdOffset)
      .attr('y1', sy + ny * fwdOffset)
      .attr('x2', tx + nx * fwdOffset)
      .attr('y2', ty + ny * fwdOffset);

    g.select('.link-backward, .link-bg-backward')
      .attr('x1', tx + nx * bwdOffset)
      .attr('y1', ty + ny * bwdOffset)
      .attr('x2', sx + nx * bwdOffset)
      .attr('y2', sy + ny * bwdOffset);
  });
}

function updateLinkStyles() {
  if (!linkElements) return;
  const maxSingleBw = Math.max(...linksData.map(d => Math.max(d.forwardBandwidth, d.backwardBandwidth)), 1);

  linkElements.each(function(d) {
    const g = d3.select(this);
    const fwdBw = d.forwardBandwidth || 0;
    const bwdBw = d.backwardBandwidth || 0;

    const fwdVisible = fwdBw > maxSingleBw * 0.03;
    const bwdVisible = bwdBw > maxSingleBw * 0.03;

    g.select('.link-forward')
      .attr('stroke-width', fwdVisible ? getBandwidthWidth(fwdBw, maxSingleBw) : 0)
      .attr('display', fwdVisible ? null : 'none')
      .attr('stroke', fwdVisible ? '#00d4ff' : 'transparent');

    g.select('.link-backward')
      .attr('stroke-width', bwdVisible ? getBandwidthWidth(bwdBw, maxSingleBw) : 0)
      .attr('display', bwdVisible ? null : 'none')
      .attr('stroke', bwdVisible ? '#f59e0b' : 'transparent');

    g.select('.link-bg-forward')
      .attr('stroke-width', fwdVisible ? Math.max(2, getBandwidthWidth(fwdBw, maxSingleBw) + 2) : 0)
      .attr('display', fwdVisible ? null : 'none');

    g.select('.link-bg-backward')
      .attr('stroke-width', bwdVisible ? Math.max(2, getBandwidthWidth(bwdBw, maxSingleBw) + 2) : 0)
      .attr('display', bwdVisible ? null : 'none');
  });
}

function renderNodes() {
  const nodesGroup = topologySvg.select('.nodes-group');

  const node = nodesGroup.selectAll('g.node-group')
    .data(nodesData, d => d.id);

  const nodeEnter = node.enter()
    .append('g')
    .attr('class', 'node-group')
    .call(d3.drag()
      .on('start', dragstarted)
      .on('drag', dragged)
      .on('end', dragended));

  nodeEnter.append('circle')
    .attr('class', 'node-glow')
    .attr('r', d => getNodeRadius(d.type) + 8)
    .attr('fill', d => d.color)
    .attr('fill-opacity', 0.15);

  nodeEnter.append('circle')
    .attr('class', 'node-circle')
    .attr('r', d => getNodeRadius(d.type))
    .attr('fill', d => d.color)
    .attr('stroke', d => d3.color(d.color).brighter(0.5))
    .attr('stroke-width', 2)
    .on('mouseover', function(event, d) {
      showNodeTooltip(event, d);
    })
    .on('mousemove', function(event, d) {
      showNodeTooltip(event, d);
    })
    .on('mouseout', hideTooltip);

  nodeEnter.append('text')
    .attr('class', 'node-label')
    .attr('text-anchor', 'middle')
    .attr('dy', d => getNodeRadius(d.type) + 16)
    .attr('fill', '#9ca3af')
    .attr('font-size', '11px')
    .text(d => d.name);

  node.exit().remove();

  nodeElements = nodesGroup.selectAll('g.node-group');

  simulation.on('tick', onTick);
}

function onTick() {
  if (!nodeElements || !linkElements) return;
  nodeElements.attr('transform', d => `translate(${d.x}, ${d.y})`);
  updateLinkPositions();
  updateThreatHaloPositions();
}

function updateNodeAlertStates() {
  if (!nodeElements) return;

  const maxBw = Math.max(...linksData.map(d => d.bandwidth), 1);

  nodeElements.each(function(d) {
    const nodeBw = linksData.reduce((sum, l) => {
      const src = l.source.id || l.source;
      const tgt = l.target.id || l.target;
      if (src === d.id || tgt === d.id) sum += l.bandwidth;
      return sum;
    }, 0);

    const isAlert = (nodeBw / maxBw) > 0.6;
    const isThreat = anomalousDevices.has(d.id);
    const circle = d3.select(this).select('.node-circle');
    const glow = d3.select(this).select('.node-glow');

    if (isThreat) {
      circle
        .attr('fill', '#dc2626')
        .attr('stroke', '#f87171')
        .attr('stroke-width', 3)
        .attr('filter', 'url(#alertPulse)');
      glow
        .attr('fill', '#dc2626')
        .attr('fill-opacity', 0.4);
    } else if (isAlert) {
      circle
        .attr('fill', '#ef4444')
        .attr('stroke', '#ff6b6b')
        .attr('stroke-width', 2)
        .attr('filter', 'url(#alertPulse)');
      glow
        .attr('fill', '#ef4444')
        .attr('fill-opacity', 0.25);
    } else {
      circle
        .attr('fill', d.color)
        .attr('stroke', d3.color(d.color).brighter(0.5))
        .attr('stroke-width', 2)
        .attr('filter', null);
      glow
        .attr('fill', d.color)
        .attr('fill-opacity', 0.15);
    }
  });
}

function updateThreatHalos() {
  const haloGroup = topologySvg.select('.threat-halo-group');
  const haloData = Array.from(anomalousDevices).map(id => {
    const node = nodesData.find(n => n.id === id);
    const anomaly = activeAnomalies.find(a => a.deviceId === id);
    return {
      id,
      node,
      severity: anomaly?.severity || 'warning'
    };
  }).filter(d => d.node);

  const halo = haloGroup.selectAll('g.threat-halo')
    .data(haloData, d => d.id);

  const haloEnter = halo.enter()
    .append('g')
    .attr('class', 'threat-halo');

  haloEnter.append('circle')
    .attr('class', 'threat-halo-ring')
    .attr('fill', 'none')
    .attr('stroke', '#ef4444')
    .attr('stroke-width', 2)
    .attr('stroke-dasharray', '4,4');

  halo.exit().remove();

  halo.select('.threat-halo-ring')
    .attr('r', d => getNodeRadius(d.node.type) + 14)
    .attr('stroke', d => {
      if (d.severity === 'critical') return '#dc2626';
      if (d.severity === 'warning') return '#f59e0b';
      return '#3b82f6';
    });

  updateThreatHaloPositions();
}

function updateThreatHaloPositions() {
  const haloGroup = topologySvg.select('.threat-halo-group');
  haloGroup.selectAll('g.threat-halo').each(function(d) {
    if (d.node && d.node.x != null) {
      d3.select(this).attr('transform', `translate(${d.node.x}, ${d.node.y})`);
    }
  });
}

function processAnomalies(anomalies) {
  activeAnomalies = anomalies || [];
  anomalousDevices = new Set(activeAnomalies.map(a => a.deviceId));

  const newAlerts = activeAnomalies.filter(a => !displayedAlertIds.has(a.id));
  newAlerts.forEach(a => {
    displayedAlertIds.add(a.id);
    showAlertNotification(a);
  });

  const resolvedIds = Array.from(displayedAlertIds).filter(id => !activeAnomalies.some(a => a.id === id));
  resolvedIds.forEach(id => displayedAlertIds.delete(id));

  updateAlertPanel();
  updateNodeAlertStates();
  updateThreatHalos();
  updateThreatBadge();
}

function updateThreatBadge() {
  const badge = document.getElementById('threat-badge');
  const countEl = document.getElementById('threat-count');
  const criticalCount = activeAnomalies.filter(a => a.severity === 'critical').length;

  if (criticalCount > 0) {
    badge.classList.add('has-threat');
    badge.classList.add('critical');
  } else if (activeAnomalies.length > 0) {
    badge.classList.add('has-threat');
    badge.classList.remove('critical');
  } else {
    badge.classList.remove('has-threat', 'critical');
  }
  countEl.textContent = activeAnomalies.length;
}

function showAlertNotification(anomaly) {
  const notification = document.createElement('div');
  notification.className = `alert-toast severity-${anomaly.severity}`;
  notification.innerHTML = `
    <div class="alert-toast-icon">${getSeverityIcon(anomaly.severity)}</div>
    <div class="alert-toast-content">
      <div class="alert-toast-title">${getAnomalyTypeLabel(anomaly.type)}</div>
      <div class="alert-toast-desc">${anomaly.deviceName}: ${anomaly.description}</div>
    </div>
    <div class="alert-toast-close">×</div>
  `;

  document.body.appendChild(notification);

  notification.querySelector('.alert-toast-close').addEventListener('click', () => {
    notification.remove();
  });

  setTimeout(() => {
    notification.classList.add('closing');
    setTimeout(() => notification.remove(), 500);
  }, 8000);
}

function updateAlertPanel() {
  const panel = document.getElementById('alert-panel');
  const list = document.getElementById('alert-list');
  const countEl = document.getElementById('alert-count');

  countEl.textContent = `${activeAnomalies.length} 个活动告警`;

  if (activeAnomalies.length === 0) {
    list.innerHTML = '<div class="alert-empty">暂无威胁检测</div>';
    return;
  }

  const sorted = [...activeAnomalies].sort((a, b) => {
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });

  list.innerHTML = sorted.map(a => `
    <div class="alert-item severity-${a.severity}">
      <div class="alert-item-icon">${getSeverityIcon(a.severity)}</div>
      <div class="alert-item-content">
        <div class="alert-item-header">
          <span class="alert-item-type">${getAnomalyTypeLabel(a.type)}</span>
          <span class="alert-item-time">${formatTime(a.startTime)}</span>
        </div>
        <div class="alert-item-desc">${a.description}</div>
        <div class="alert-item-details">
          <span class="alert-device">📡 ${a.deviceName}</span>
          <span class="alert-peer">↔️ ${a.peerDeviceName}</span>
          <span class="alert-bw">📊 ${a.details.currentBandwidth} Mbps</span>
        </div>
      </div>
    </div>
  `).join('');
}

function getSeverityIcon(severity) {
  const icons = {
    critical: '🔴',
    warning: '🟡',
    info: '🔵'
  };
  return icons[severity] || '⚪';
}

function getAnomalyTypeLabel(type) {
  const labels = {
    bandwidth_surge: '带宽急剧激增',
    bandwidth_spike: '带宽异常峰值',
    packet_loss_surge: '丢包率急剧上升',
    high_packet_loss: '高丢包率',
    traffic_reversal: '流量方向反转',
    data_exfiltration: '疑似数据泄露',
    traffic_drop: '流量中断',
    suspicious_scan: '可疑端口扫描',
    unusual_protocol: '非标准协议',
    abnormal_connection: '异常连接模式'
  };
  return labels[type] || type;
}

function formatTime(timestamp) {
  const date = new Date(timestamp);
  return date.toLocaleTimeString('zh-CN', { hour12: false });
}

function getNodeRadius(type) {
  const radiusMap = {
    gateway: 22,
    server: 20,
    switch: 18,
    camera: 14,
    sensor: 10
  };
  return radiusMap[type] || 12;
}

function getBandwidthWidth(bandwidth, maxBw) {
  const minWidth = 1;
  const maxWidth = 8;
  const ratio = Math.log10(bandwidth + 1) / Math.log10(maxBw + 1);
  return minWidth + ratio * (maxWidth - minWidth);
}

function getBandwidthColor(bandwidth, maxBw) {
  const ratio = bandwidth / maxBw;
  if (ratio > 0.8) return '#ef4444';
  if (ratio > 0.5) return '#f59e0b';
  if (ratio > 0.2) return '#00d4ff';
  return '#10b981';
}

function dragstarted(event, d) {
  if (!event.active) simulation.alphaTarget(0.3).restart();
  d.fx = d.x;
  d.fy = d.y;
}

function dragged(event, d) {
  d.fx = event.x;
  d.fy = event.y;
}

function dragended(event, d) {
  if (!event.active) simulation.alphaTarget(0);
  d.fx = null;
  d.fy = null;
}

function showNodeTooltip(event, d) {
  const totalBw = linksData.reduce((sum, l) => {
    const src = l.source.id || l.source;
    const tgt = l.target.id || l.target;
    if (src === d.id || tgt === d.id) sum += l.bandwidth;
    return sum;
  }, 0);

  const linkCount = linksData.filter(l => {
    const src = l.source.id || l.source;
    const tgt = l.target.id || l.target;
    return src === d.id || tgt === d.id;
  }).length;

  tooltip.innerHTML = `
    <div class="tooltip-title">${d.name}</div>
    <div class="tooltip-row"><span class="tooltip-label">类型</span><span class="tooltip-value">${getTypeLabel(d.type)}</span></div>
    <div class="tooltip-row"><span class="tooltip-label">IP 地址</span><span class="tooltip-value">${d.ip}</span></div>
    <div class="tooltip-row"><span class="tooltip-label">总流量</span><span class="tooltip-value">${totalBw.toFixed(1)} Mbps</span></div>
    <div class="tooltip-row"><span class="tooltip-label">连接数</span><span class="tooltip-value">${linkCount}</span></div>
  `;
  positionTooltip(event);
  tooltip.classList.add('visible');
}

function showLinkTooltip(event, d) {
  const srcName = deviceMap.get(d.source.id || d.source)?.name || d.source;
  const tgtName = deviceMap.get(d.target.id || d.target)?.name || d.target;
  const fwdBw = d.forwardBandwidth || 0;
  const bwdBw = d.backwardBandwidth || 0;

  tooltip.innerHTML = `
    <div class="tooltip-title">链路信息</div>
    <div class="tooltip-row"><span class="tooltip-label">源</span><span class="tooltip-value">${srcName}</span></div>
    <div class="tooltip-row"><span class="tooltip-label">目的</span><span class="tooltip-value">${tgtName}</span></div>
    <div class="tooltip-row"><span class="tooltip-label">协议</span><span class="tooltip-value">${d.protocol}</span></div>
    <div class="tooltip-row"><span class="tooltip-label" style="color:#00d4ff">→ 正向</span><span class="tooltip-value" style="color:#00d4ff">${fwdBw.toFixed(2)} Mbps</span></div>
    <div class="tooltip-row"><span class="tooltip-label" style="color:#f59e0b">← 反向</span><span class="tooltip-value" style="color:#f59e0b">${bwdBw.toFixed(2)} Mbps</span></div>
    <div class="tooltip-row"><span class="tooltip-label">总带宽</span><span class="tooltip-value">${d.bandwidth.toFixed(2)} Mbps</span></div>
    <div class="tooltip-row"><span class="tooltip-label">丢包率</span><span class="tooltip-value">${d.packetLoss.toFixed(2)}%</span></div>
  `;
  positionTooltip(event);
  tooltip.classList.add('visible');
}

function positionTooltip(event) {
  const x = event.pageX + 15;
  const y = event.pageY + 15;
  tooltip.style.left = x + 'px';
  tooltip.style.top = y + 'px';
}

function hideTooltip() {
  tooltip.classList.remove('visible');
}

function getTypeLabel(type) {
  const labels = {
    gateway: '网关',
    sensor: '传感器',
    camera: '摄像头',
    server: '服务器',
    switch: '交换机'
  };
  return labels[type] || type;
}

function initBandwidthChart() {
  bandwidthSvg = d3.select('#bandwidth-chart')
    .append('svg')
    .attr('width', '100%')
    .attr('height', '100%')
    .attr('viewBox', `0 0 ${BW_WIDTH} ${BW_HEIGHT}`)
    .attr('preserveAspectRatio', 'xMidYMid meet');

  const innerWidth = BW_WIDTH - BW_MARGIN.left - BW_MARGIN.right;
  const innerHeight = BW_HEIGHT - BW_MARGIN.top - BW_MARGIN.bottom;

  xScale = d3.scaleTime().range([0, innerWidth]);
  yScale = d3.scaleLinear().range([innerHeight, 0]);

  lineGenerator = d3.line()
    .x(d => xScale(d.time))
    .y(d => yScale(d.bandwidth))
    .curve(d3.curveMonotoneX);

  areaGenerator = d3.area()
    .x(d => xScale(d.time))
    .y0(innerHeight)
    .y1(d => yScale(d.bandwidth))
    .curve(d3.curveMonotoneX);

  const defs = bandwidthSvg.append('defs');
  const gradient = defs.append('linearGradient')
    .attr('id', 'bandwidthGradient')
    .attr('x1', '0%')
    .attr('y1', '0%')
    .attr('x2', '0%')
    .attr('y2', '100%');
  gradient.append('stop').attr('offset', '0%').attr('stop-color', '#00d4ff').attr('stop-opacity', '0.4');
  gradient.append('stop').attr('offset', '100%').attr('stop-color', '#00d4ff').attr('stop-opacity', '0');

  const g = bandwidthSvg.append('g')
    .attr('transform', `translate(${BW_MARGIN.left}, ${BW_MARGIN.top})`);

  g.append('g').attr('class', 'grid x-grid');
  g.append('g').attr('class', 'grid y-grid');

  g.append('path')
    .attr('class', 'area-fill')
    .attr('fill', 'url(#bandwidthGradient)');

  g.append('path')
    .attr('class', 'bandwidth-line');

  g.append('g')
    .attr('class', 'axis x-axis')
    .attr('transform', `translate(0, ${innerHeight})`);

  g.append('g')
    .attr('class', 'axis y-axis');
}

function renderBandwidthChart() {
  if (bandwidthHistory.length < 2) return;

  const data = bandwidthHistory.slice(-600);

  xScale.domain(d3.extent(data, d => d.time));
  yScale.domain([0, d3.max(data, d => d.bandwidth) * 1.1]);

  const g = bandwidthSvg.select('g');

  const xAxis = d3.axisBottom(xScale)
    .ticks(5)
    .tickFormat(d3.timeFormat('%H:%M:%S'));

  const yAxis = d3.axisLeft(yScale)
    .ticks(5)
    .tickFormat(d => d.toFixed(0));

  g.select('.x-grid')
    .attr('transform', `translate(0, ${yScale.range()[0]})`)
    .call(d3.axisBottom(xScale).ticks(5).tickSize(-yScale.range()[0]).tickFormat(''));

  g.select('.y-grid')
    .call(d3.axisLeft(yScale).ticks(5).tickSize(-xScale.range()[1]).tickFormat(''));

  g.select('.x-axis').call(xAxis);
  g.select('.y-axis').call(yAxis);

  g.select('.area-fill')
    .datum(data)
    .attr('d', areaGenerator);

  g.select('.bandwidth-line')
    .datum(data)
    .attr('d', lineGenerator);
}

function updateStats(totalBandwidth, deviceCount, linkCount, avgPacketLoss) {
  document.getElementById('total-bandwidth').textContent = totalBandwidth.toFixed(1);
  document.getElementById('device-count').textContent = deviceCount;
  document.getElementById('link-count').textContent = linkCount;
  document.getElementById('avg-packet-loss').textContent = avgPacketLoss.toFixed(2);
}

function updateLinksList(links) {
  const container = document.getElementById('links-list');
  const sorted = [...links].sort((a, b) => b.bandwidth - a.bandwidth).slice(0, 10);

  const existingItems = container.querySelectorAll('.link-item');

  if (existingItems.length !== sorted.length) {
    container.innerHTML = sorted.map(link => buildLinkItemHTML(link)).join('');
    return;
  }

  sorted.forEach((link, i) => {
    const el = existingItems[i];
    const srcName = deviceMap.get(link.source)?.name || link.source;
    const tgtName = deviceMap.get(link.target)?.name || link.target;
    const isHighLoss = link.packetLoss > 5;

    const nodesEl = el.querySelector('.link-nodes');
    const metaEl = el.querySelector('.link-meta');
    const bwValueEl = el.querySelector('.bandwidth-value');
    const lossValueEl = el.querySelector('.loss-value');

    if (nodesEl) nodesEl.textContent = `${srcName} → ${tgtName}`;
    if (metaEl) {
      metaEl.innerHTML = `<span class="protocol">${link.protocol}</span><span>丢包: <span class="loss-value">${link.packetLoss.toFixed(2)}%</span></span>`;
    }
    if (bwValueEl) bwValueEl.textContent = link.bandwidth.toFixed(1);
    if (lossValueEl) lossValueEl.textContent = link.packetLoss.toFixed(2) + '%';

    if (isHighLoss) {
      el.classList.add('high-loss');
    } else {
      el.classList.remove('high-loss');
    }
  });
}

function buildLinkItemHTML(link) {
  const srcName = deviceMap.get(link.source)?.name || link.source;
  const tgtName = deviceMap.get(link.target)?.name || link.target;
  const isHighLoss = link.packetLoss > 5;

  return `
    <div class="link-item ${isHighLoss ? 'high-loss' : ''}">
      <div class="link-info">
        <div class="link-nodes">${srcName} → ${tgtName}</div>
        <div class="link-meta">
          <span class="protocol">${link.protocol}</span>
          <span>丢包: <span class="loss-value">${link.packetLoss.toFixed(2)}%</span></span>
        </div>
      </div>
      <div class="link-bandwidth">
        <span class="bandwidth-value">${link.bandwidth.toFixed(1)}</span>
        <span class="bandwidth-unit">Mbps</span>
      </div>
    </div>
  `;
}

function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.hostname}:8080`;

  const statusIndicator = document.querySelector('.status-indicator');
  const statusText = document.getElementById('connection-status');

  const ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log('WebSocket connected');
    statusIndicator.classList.remove('disconnected');
    statusIndicator.classList.add('connected');
    statusText.textContent = '已连接';
  };

  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);

    if (message.type === 'init') {
      handleInitData(message.data);
    } else if (message.type === 'update') {
      handleUpdateData(message.data);
    }
  };

  ws.onclose = () => {
    console.log('WebSocket disconnected');
    statusIndicator.classList.remove('connected');
    statusIndicator.classList.add('disconnected');
    statusText.textContent = '连接断开';

    setTimeout(() => {
      connectWebSocket();
    }, 3000);
  };

  ws.onerror = (error) => {
    console.error('WebSocket error:', error);
  };
}

function handleInitData(data) {
  nodesData = data.devices;
  linksData = data.links;
  bandwidthHistory = data.bandwidthHistory;

  linksMap = new Map(linksData.map(l => [`${l.source}-${l.target}`, l]));

  updateTopology(data.devices, data.links);
  renderBandwidthChart();
  processAnomalies(data.anomalies);

  const avgLoss = data.links.reduce((sum, l) => sum + l.packetLoss, 0) / data.links.length;
  updateStats(data.totalBandwidth, data.devices.length, data.links.length, avgLoss);
  updateLinksList(data.links);
}

function handleUpdateData(data) {
  bandwidthHistory = data.bandwidthHistory;

  data.links.forEach(updated => {
    const key = `${updated.source}-${updated.target}`;
    const existing = linksMap.get(key);
    if (existing) {
      existing.bandwidth = updated.bandwidth;
      existing.forwardBandwidth = updated.forwardBandwidth;
      existing.backwardBandwidth = updated.backwardBandwidth;
      existing.packetLoss = updated.packetLoss;
    }
  });

  updateLinkStyles();
  updateNodeAlertStates();
  processAnomalies(data.anomalies);
  renderBandwidthChart();

  const avgLoss = data.links.reduce((sum, l) => sum + l.packetLoss, 0) / data.links.length;
  updateStats(data.totalBandwidth, data.devices.length, data.links.length, avgLoss);
  updateLinksList(data.links);
}

window.addEventListener('load', init);
