import React, { useState, useEffect, useRef, useCallback } from 'react';

export default function AdminDashboard() {
  const [logs, setLogs] = useState([]);
  const [pendingApproval, setPendingApproval] = useState(null);
  const [activeFarm, setActiveFarm] = useState('hakama');
  const [wsStatus, setWsStatus] = useState('connecting'); // 'connecting' | 'connected' | 'disconnected'
  
  // ─── PLATFORM GLOBAL DATA STATES ─────────────────────────────────────────
  const [masterData, setMasterData] = useState({
    users: [], farms: [], crops: [], weather_logs: [], recommendations: [], chat_logs: []
  });
  const [activeSubTab, setActiveSubTab] = useState('users'); 
  const [loadingData, setLoadingData] = useState(true);

  const consoleEndRef = useRef(null);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);

  // ─── WebSocket connection engine ─────────────────────────────────────────
  const connectWebSocket = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
    }

    const token = window.localStorage.getItem('hasad_token') ?? '';
    const wsUrl = `ws://localhost:8000/admin/ws/logs?token=${token}&field=${activeFarm}`;

    setWsStatus('connecting');
    
    const ws = new window.WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsStatus('connected');
    };

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'LOG') {
          setLogs((prev) => [...prev, payload.data]);
        } else if (payload.type === 'APPROVAL_REQUIRED') {
          setPendingApproval(payload.data);
        }
      } catch (err) {
        window.console.error('Error reading system data string');
      }
    };

    ws.onclose = () => {
      setWsStatus('disconnected');
      reconnectTimerRef.current = setTimeout(() => {
        connectWebSocket();
      }, 4000);
    };

    ws.onerror = () => {
      setWsStatus('disconnected');
    };
  }, [activeFarm]);

  // ─── UNIFIED GLOBAL BACKEND DATA CONSUMER ──────────────────────────────
  const fetchMasterData = useCallback(async () => {
    try {
      setLoadingData(true);
      const token = window.localStorage.getItem('hasad_token') ?? '';
      
      const response = await fetch('http://localhost:8000/admin/master-data', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        setMasterData(data);
      }
    } catch (err) {
      window.console.error('Failed loading master system statistics', err);
    } finally {
      setLoadingData(false);
    }
  }, []);

  // ─── VISIBLE DIAGNOSTIC USER DELETION PIPELINE ────────────────────────────
  const handleDeleteUser = async (userId) => {
    if (!window.confirm("Are you absolutely sure you want to permanently delete this user and all their farms from HASAD?")) return;
    
    try {
      const token = window.localStorage.getItem('hasad_token') ?? '';
      const response = await fetch(`http://localhost:8000/admin/users/${userId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.ok) {
        // Reload your matrix list immediately so the row disappears
        fetchMasterData();
        window.alert("Account and all associated farm metrics successfully purged!");
      } else {
        const errorDetails = await response.json().catch(() => ({}));
        window.alert(`Database rejected command: ${errorDetails.detail || 'Foreign Constraint Blocker'}`);
      }
    } catch (err) {
      window.alert("Network link failure: Could not reach the administration endpoint.");
    }
  };
  // Hook into lifecycle rules safely
  useEffect(() => {
    connectWebSocket();
    return () => {
      window.clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [connectWebSocket]);

  // Load master system matrices on component startup
  useEffect(() => {
    fetchMasterData();
  }, [fetchMasterData]);

  // Auto-scroll terminal box to latest log entry
  useEffect(() => {
    consoleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  // ─── Human in the Loop Decision Post ─────────────────────────────────────
  const handleApprovalDecision = async (isApproved) => {
    if (!pendingApproval) return;
    
    try {
      const response = await fetch('http://localhost:8000/admin/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: pendingApproval.action,
          farm_id: pendingApproval.farm_id,
          approved: isApproved
        })
      });
      if (response.ok) {
        setPendingApproval(null);
        fetchMasterData();
      }
    } catch (err) {
      window.console.error('Could not send approval status');
    }
  };

  return (
    <div style={S.container}>
      {/* Top Controller Row */}
      <div style={S.topBar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <h2 style={S.title}>HASAD Management Center</h2>
          <span style={wsStatus === 'connected' ? S.badgeOnline : S.badgeOffline}>
            {wsStatus === 'connected' ? '● LIVE' : '● OFFLINE'}
          </span>
        </div>
        <div>
          <label style={S.label}>Monitoring Target: </label>
          <select value={activeFarm} onChange={(e) => setActiveFarm(e.target.value)} style={S.select}>
            <option value="hakama">hakama</option>
            <option value="maan">maan</option>
          </select>
        </div>
      </div>

      {/* Interception Layer Component */}
      <div style={S.section}>
        <h3 style={S.sectionTitle}>Agent Authorization Requests</h3>
        {pendingApproval ? (
          <div style={S.approvalCard}>
            <p style={S.approvalText}>
              ⚠️ <strong>AI Agent Intervention:</strong> Requesting authorization to execute <u>{pendingApproval.action}</u> on target field context <strong>"{pendingApproval.farm_id}"</strong>.
            </p>
            <div style={S.btnGroup}>
              <button onClick={() => handleApprovalDecision(true)} style={S.approveBtn}>Approve & Open Valves</button>
              <button onClick={() => handleApprovalDecision(false)} style={S.denyBtn}>Reject Action</button>
            </div>
          </div>
        ) : (
          <p style={S.emptyText}>✔ Autonomous system pipeline clear. No pending approval requests.</p>
        )}
      </div>

      {/* Terminal View Output */}
      <div style={S.section}>
        <h3 style={S.sectionTitle}>Agent Execution Log Matrix</h3>
        <div style={S.consoleBox}>
          {logs.length === 0 && <div style={{ color: '#475569' }}>&gt; Awaiting agent invocation or background loop data...</div>}
          {logs.map((log, i) => (
            <div key={i} style={S.logLine}>
              <span style={S.S_timestamp}>[{new Date().toLocaleTimeString()}]</span> {log}
            </div>
          ))}
          <div ref={consoleEndRef} />
        </div>
      </div>

      {/* ─── GLOBAL DATA MATRIX COMPONENT ───────────────── */}
      <div style={S.matrixCard}>
        <div style={S.matrixHeader}>
          <h2 style={S.matrixTitle}>🌐 System Fleet Relational Matrix (All Users Network)</h2>
          <button onClick={fetchMasterData} style={S.refreshBtn}>
            🔄 Refresh Core Metrics
          </button>
        </div>

        {/* Tab Selection Row */}
        <div style={S.tabRow}>
          {['users', 'farms', 'crops', 'weather_logs', 'recommendations', 'chat_logs'].map((tab) => (
            <button 
              key={tab} 
              onClick={() => setActiveSubTab(tab)}
              style={{
                ...S.tabBtn,
                background: activeSubTab === tab ? '#0F766E' : '#334155',
                color: 'white'
              }}
            >
              {tab.replace('_', ' ')} ({masterData[tab]?.length || 0})
            </button>
          ))}
        </div>

        {loadingData ? (
          <p style={{ color: '#94A3B8', fontSize: '14px', fontFamily: 'monospace' }}>Querying relational metrics from Postgres...</p>
        ) : (
          <div style={S.dataGridWrapper}>
            
            {/* USERS GLOBAL MATRIX VIEW WITH MINIMALIST DISMISS CROSS */}
            {activeSubTab === 'users' && (
              <table style={S.table}>
                <thead>
                  <tr style={S.thRow}>
                    <th style={S.th}>User ID</th>
                    <th style={S.th}>Username</th>
                    <th style={S.th}>Email Address</th>
                    <th style={S.th}>System Authorization Role</th>
                    <th style={{ ...S.th, textAlign: 'right', paddingRight: '20px' }}>Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {masterData.users.map((u) => (
                    <tr key={u.id} style={S.tr}>
                      <td style={{ ...S.td, color: '#64748B', fontFamily: 'monospace', fontSize: '11px' }}>{u.id}</td>
                      <td style={{ ...S.td, fontWeight: 'bold', color: '#0F172A' }}>{u.username}</td>
                      <td style={S.td}>{u.email}</td>
                      <td style={{ ...S.td, fontWeight: 'bold', color: u.role === 'admin' ? '#D97706' : '#10B981' }}>
                        {u.role.toUpperCase()}
                      </td>
                      <td style={{ ...S.td, textAlign: 'right', paddingRight: '24px' }}>
                        <button
                          onClick={() => handleDeleteUser(u.id)}
                          style={{
                            background: 'none', border: 'none', color: '#94A3B8',
                            fontSize: '16px', fontWeight: 'bold', cursor: 'pointer',
                            padding: '4px 8px', borderRadius: '4px',
                            transition: 'color 0.2s, background-color 0.2s',
                          }}
                          onMouseEnter={(e) => {
                            e.target.style.color = '#EF4444';
                            e.target.style.backgroundColor = '#FEE2E2';
                          }}
                          onMouseLeave={(e) => {
                            e.target.style.color = '#94A3B8';
                            e.target.style.backgroundColor = 'transparent';
                          }}
                          title="Delete User"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* FARMS GLOBAL MATRIX VIEW */}
            {activeSubTab === 'farms' && (
              <table style={S.table}>
                <thead>
                  <tr style={S.thRow}>
                    <th style={S.th}>Farm ID</th>
                    <th style={S.th}>Farm Descriptor</th>
                    <th style={S.th}>Owner Relationship Code (User ID)</th>
                    <th style={S.th}>Active Valve State</th>
                  </tr>
                </thead>
                <tbody>
                  {masterData.farms.map((f) => (
                    <tr key={f.id} style={S.tr}>
                      <td style={{ ...S.td, color: '#64748B', fontFamily: 'monospace', fontSize: '11px' }}>{f.id}</td>
                      <td style={{ ...S.td, fontWeight: 'bold', color: '#0F766E' }}>{f.name}</td>
                      <td style={{ ...S.td, color: '#475569', fontSize: '12px' }}>{f.user_id}</td>
                      <td style={S.td}>
                        <span style={{
                          padding: '4px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 'bold',
                          background: f.is_irrigating ? '#D1FAE5' : '#E2E8F0',
                          color: f.is_irrigating ? '#065F46' : '#475569'
                        }}>
                          {f.is_irrigating ? '💧 ACTIVE IRRIGATION' : '💤 VALVES SHUT'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* CROPS GLOBAL MATRIX VIEW */}
            {activeSubTab === 'crops' && (
              <table style={S.table}>
                <thead>
                  <tr style={S.thRow}>
                    <th style={S.th}>Crop ID</th>
                    <th style={S.th}>Associated Farm ID</th>
                    <th style={S.th}>Vegetation Profile Type</th>
                    <th style={S.th}>Planting Milestone Date</th>
                  </tr>
                </thead>
                <tbody>
                  {masterData.crops.length === 0 ? (
                    <tr><td colSpan="4" style={S.noDataTd}>No crop registrations recorded in network repository.</td></tr>
                  ) : (
                    masterData.crops.map((c) => (
                      <tr key={c.id} style={S.tr}>
                        <td style={{ ...S.td, color: '#64748B', fontFamily: 'monospace' }}>{c.id}</td>
                        <td style={S.td}>{c.farm_id}</td>
                        <td style={{ ...S.td, fontWeight: 'bold' }}>{c.crop_type}</td>
                        <td style={S.td}>{c.planting_date}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {/* WEATHER GLOBAL LOGGER LOGS */}
            {activeSubTab === 'weather_logs' && (
              <table style={S.table}>
                <thead>
                  <tr style={S.thRow}>
                    <th style={S.th}>Log Packet ID</th>
                    <th style={S.th}>Ambient Temperature</th>
                    <th style={S.th}>Relative Humidity</th>
                    <th style={S.th}>Ingestion Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {masterData.weather_logs.length === 0 ? (
                    <tr><td colSpan="4" style={S.noDataTd}>No historical meteorological log transmissions found.</td></tr>
                  ) : (
                    masterData.weather_logs.map((w) => (
                      <tr key={w.id} style={S.tr}>
                        <td style={{ ...S.td, color: '#64748B', fontFamily: 'monospace' }}>{w.id}</td>
                        <td style={S.td}>{w.temperature}°C</td>
                        <td style={S.td}>{w.humidity}%</td>
                        <td style={{ ...S.td, fontSize: '12px', color: '#64748B' }}>{w.created_at}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {/* AI RECOMMENDATIONS AUDITING LOG */}
            {activeSubTab === 'recommendations' && (
              <table style={S.table}>
                <thead>
                  <tr style={S.thRow}>
                    <th style={S.th}>Recommendation Hash ID</th>
                    <th style={S.th}>Target Farm Ref</th>
                    <th style={S.th}>Model Core Analysis Logic</th>
                    <th style={S.th}>Computation Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {masterData.recommendations.length === 0 ? (
                    <tr><td colSpan="4" style={S.noDataTd}>No structural irrigation recommendation vectors generated yet.</td></tr>
                  ) : (
                    masterData.recommendations.map((r) => (
                      <tr key={r.id} style={S.tr}>
                        <td style={{ ...S.td, color: '#64748B', fontFamily: 'monospace' }}>{r.id}</td>
                        <td style={S.td}>{r.farm_id}</td>
                        <td style={{ ...S.td, color: '#1E293B', fontStyle: 'italic', fontSize: '13px' }}>{r.text}</td>
                        <td style={{ ...S.td, fontSize: '12px', color: '#64748B' }}>{r.created_at}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {/* LIVE CONVERSATION HISTORY TRAFFIC STREAM */}
            {activeSubTab === 'chat_logs' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {masterData.chat_logs.length === 0 ? (
                  <p style={S.noDataTd}>No cross-network chat transcripts logged in data warehouse.</p>
                ) : (
                  masterData.chat_logs.map((chat) => (
                    <div key={chat.id} style={S.chatLogItem}>
                      <div style={S.chatMetadata}>
                        <span>👤 Farmer ID Ref: <strong>{chat.user_id}</strong></span>
                        <span>⏱ Received: {chat.created_at}</span>
                      </div>
                      <p style={{ margin: '0 0 6px 0', color: '#334155', fontSize: '13px' }}>
                        <strong>Prompt Input:</strong> "{chat.message}"
                      </p>
                      <p style={{ margin: '0', color: '#0F766E', fontSize: '13px' }}>
                        <strong>HASAD Inference Engine:</strong> "{chat.response}"
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

          </div>
        )}
      </div>
    </div>
  );
}

// Complete operational styles object
const S = {
  container: { padding: '24px', maxWidth: '1200px', margin: '0 auto', fontFamily: 'sans-serif' },
  topBar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid #E2E8F0', paddingBottom: '16px', marginBottom: '24px' },
  title: { margin: 0, color: '#0F766E', fontSize: '22px', fontWeight: '700' },
  badgeOnline: { background: '#DCFCE7', color: '#16A34A', padding: '4px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 'bold' },
  badgeOffline: { background: '#FEE2E2', color: '#DC2626', padding: '4px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 'bold' },
  label: { fontSize: '14px', color: '#64748B', fontWeight: '600' },
  select: { padding: '6px 12px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '14px' },
  section: { marginBottom: '32px' },
  sectionTitle: { fontSize: '14px', color: '#475569', marginBottom: '12px', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em' },
  approvalCard: { background: '#FEF3C7', borderLeft: '4px solid #D97706', padding: '16px', borderRadius: '8px' },
  approvalText: { margin: '0 0 12px 0', color: '#92400E', fontSize: '14px' },
  btnGroup: { display: 'flex', gap: '10px' },
  approveBtn: { background: '#10B981', color: 'white', border: 0, padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '13px' },
  denyBtn: { background: '#EF4444', color: 'white', border: 0, padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '13px' },
  emptyText: { color: '#64748B', fontSize: '14px', background: '#F8FAFC', padding: '16px', borderRadius: '8px', border: '1px solid #E2E8F0' },
  consoleBox: { background: '#0F172A', color: '#38BDF8', padding: '16px', borderRadius: '10px', height: '320px', overflowY: 'auto', fontFamily: 'monospace' },
  logLine: { fontSize: '13px', marginBottom: '6px', lineHeight: '1.5' },
  S_timestamp: { color: '#475569', marginRight: '8px' },

  matrixCard: { background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '24px', boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)', marginTop: '16px' },
  matrixHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' },
  matrixTitle: { margin: 0, color: '#1E293B', fontSize: '18px', fontWeight: '700' },
  refreshBtn: { background: '#FFFFFF', color: '#0F766E', border: '1px solid #0F766E', padding: '6px 14px', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: '600' },
  tabRow: { display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' },
  tabBtn: { border: 0, padding: '8px 14px', borderRadius: '6px', cursor: 'pointer', fontWeight: '600', fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.02em' },
  dataGridWrapper: { background: '#F8FAFC', padding: '16px', borderRadius: '8px', border: '1px solid #E2E8F0', maxHeight: '400px', overflowY: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left' },
  thRow: { borderBottom: '2px solid #CBD5E1' },
  th: { padding: '10px', fontSize: '12px', color: '#475569', fontWeight: 'bold', textTransform: 'uppercase' },
  tr: { borderBottom: '1px solid #E2E8F0' },
  td: { padding: '12px 10px', fontSize: '13px', color: '#334155' },
  noDataTd: { color: '#64748B', fontSize: '13px', fontStyle: 'italic', padding: '10px' },
  chatLogItem: { padding: '12px', background: '#FFFFFF', borderRadius: '6px', borderLeft: '4px solid #0F766E', boxShadow: '0 1px 2px 0 rgba(0,0,0,0.05)' },
  chatMetadata: { display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#64748B', marginBottom: '6px', borderBottom: '1px solid #F1F5F9', paddingBottom: '4px' }
};