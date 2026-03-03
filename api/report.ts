import type { VercelRequest, VercelResponse } from '@vercel/node';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;
const RESEND_API_KEY = process.env.RESEND_API_KEY!;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;

async function supabaseQuery(table: string, params: string = '') {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${params}`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json'
    }
  });
  return res.json();
}

async function geminiInsight(prompt: string): Promise<string> {
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 150 }
      })
    });
    const data: any = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No insight available.';
  } catch (e) {
    return 'AI insight temporarily unavailable.';
  }
}

function fmt(n: number) { return n.toLocaleString(); }
function fmtMoney(n: number) { return n.toLocaleString('en-US', { maximumFractionDigits: 0 }); }

// ---- EARTI ----
async function buildEartiEmail(): Promise<string> {
  const [containers, alerts, market] = await Promise.all([
    supabaseQuery('houston_earti_containers', 'select=*'),
    supabaseQuery('houston_earti_alerts', 'select=*&resolved=eq.false'),
    supabaseQuery('houston_earti_market', 'select=*')
  ]);

  const now = new Date();
  const date = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const timestamp = now.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  const containersOk = containers.filter((c: any) => c.status === 'optimal').length;
  const activeAlerts = alerts.length;
  const totalYield = containers.reduce((s: number, c: any) => s + (parseFloat(c.yield_kg_projected) || 0), 0);

  // Revenue: sum(yield * market price)
  const marketPriceMap: Record<string, number> = {};
  for (const m of market) {
    marketPriceMap[m.crop?.toLowerCase()] = parseFloat(m.price_per_kg) || 0;
  }
  let revenue = 0;
  for (const c of containers) {
    const crop = c.crop?.toLowerCase();
    const price = marketPriceMap[crop] || 8;
    revenue += (parseFloat(c.yield_kg_projected) || 0) * price;
  }

  // Container cards
  const statusColors: Record<string, string> = { optimal: '#22c55e', warning: '#eab308', critical: '#ef4444', offline: '#94a3b8' };
  const containerCards = containers.map((c: any) => {
    const color = statusColors[c.status] || '#94a3b8';
    return `<table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:6px;margin-bottom:8px;overflow:hidden;">
  <tr>
    <td style="padding:12px 16px;border-left:4px solid ${color};">
      <table width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td style="color:#0f172a;font-size:14px;font-weight:600;">${c.name || c.id}</td>
        <td style="text-align:right;color:${color};font-size:12px;font-weight:600;text-transform:uppercase;">${c.status}</td>
      </tr>
      <tr>
        <td colspan="2" style="color:#64748b;font-size:12px;padding-top:4px;">
          ${c.crop || 'Unknown crop'} | Temp: ${c.temperature_c || 'N/A'}°C | Humidity: ${c.humidity_pct || 'N/A'}% | Yield: ${c.yield_kg_projected || 0}kg projected
        </td>
      </tr>
      </table>
    </td>
  </tr>
</table>`;
  }).join('\n');

  // Alert cards
  const alertCards = alerts.length === 0 
    ? '<p style="color:#22c55e;font-size:13px;">✓ No active alerts</p>'
    : alerts.map((a: any) => `<table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #fca5a5;border-radius:6px;margin-bottom:8px;background:#fef2f2;">
  <tr>
    <td style="padding:12px 16px;">
      <div style="color:#dc2626;font-size:13px;font-weight:600;">${a.alert_type || 'Alert'} — ${a.container_id || ''}</div>
      <div style="color:#7f1d1d;font-size:12px;margin-top:4px;">${a.message || ''}</div>
    </td>
  </tr>
</table>`).join('\n');

  // Market rows
  const marketRows = market.map((m: any) => `<tr>
  <td style="padding:10px 12px;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${m.crop}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${m.demand_level || 'N/A'}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">$${m.price_per_kg}/kg</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${m.restaurant_buyers || 0}</td>
</tr>`).join('\n');

  const recommendation = await geminiInsight(
    `You are an agricultural AI. Based on this farm data: ${containersOk}/6 containers optimal, ${activeAlerts} active alerts, ${totalYield.toFixed(0)}kg projected yield, revenue estimate $${fmtMoney(revenue)}. Write exactly 2 sentences of actionable farm operations recommendation for a Houston container farm operator. Be specific and data-driven.`
  );

  const template = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:32px 16px;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
<tr><td style="background:linear-gradient(135deg,#064e3b 0%,#065f46 50%,#047857 100%);padding:40px 40px 32px;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr><td style="color:#6ee7b7;font-size:11px;letter-spacing:2px;text-transform:uppercase;font-weight:600;">Farm Intelligence Platform</td></tr>
  <tr><td style="color:#ffffff;font-size:28px;font-weight:700;padding-top:8px;line-height:1.2;">EARTI Container Farm<br>Operations Report</td></tr>
  <tr><td style="color:#a7f3d0;font-size:13px;padding-top:12px;">Generated ${date} | Sensor data as of ${timestamp}</td></tr>
  </table>
</td></tr>
<tr><td style="padding:0;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr>
    <td width="25%" style="background:#f0fdf4;padding:16px;text-align:center;border-bottom:3px solid #22c55e;"><div style="color:#15803d;font-size:24px;font-weight:700;">${containersOk}/6</div><div style="color:#166534;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Healthy</div></td>
    <td width="25%" style="background:#fef9c3;padding:16px;text-align:center;border-bottom:3px solid #eab308;"><div style="color:#a16207;font-size:24px;font-weight:700;">${activeAlerts}</div><div style="color:#854d0e;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Active Alerts</div></td>
    <td width="25%" style="background:#eff6ff;padding:16px;text-align:center;border-bottom:3px solid #3b82f6;"><div style="color:#2563eb;font-size:24px;font-weight:700;">${totalYield.toFixed(0)} kg</div><div style="color:#1e40af;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Projected Yield</div></td>
    <td width="25%" style="background:#f0fdf4;padding:16px;text-align:center;border-bottom:3px solid #10b981;"><div style="color:#059669;font-size:24px;font-weight:700;">$${fmtMoney(revenue)}</div><div style="color:#047857;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Revenue Est.</div></td>
  </tr>
  </table>
</td></tr>
<tr><td style="padding:32px 40px 16px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Container Status Overview</h2>
  ${containerCards}
</td></tr>
<tr><td style="padding:16px 40px 16px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Active Alerts</h2>
  ${alertCards}
</td></tr>
<tr><td style="padding:16px 40px 32px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Houston Market Intelligence</h2>
  <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <tr style="background:#f8fafc;">
      <th style="padding:10px 12px;text-align:left;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Crop</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Demand</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Price/kg</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Restaurants</th>
    </tr>
    ${marketRows}
  </table>
</td></tr>
<tr><td style="padding:0 40px 32px;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0fdf4;border-radius:8px;padding:24px;border:1px solid #bbf7d0;">
  <tr><td>
    <h3 style="color:#15803d;font-size:16px;font-weight:600;margin:0 0 8px;">AI Recommendation</h3>
    <p style="color:#166534;font-size:14px;margin:0;line-height:1.6;">${recommendation}</p>
  </td></tr>
  </table>
</td></tr>
<tr><td style="padding:0 40px 40px;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#064e3b;border-radius:8px;padding:24px;">
  <tr><td style="text-align:center;">
    <p style="color:#6ee7b7;font-size:14px;margin:0 0 12px;">This report was generated by an AI operations agent from live sensor data.</p>
    <p style="color:#ffffff;font-size:16px;font-weight:600;margin:0 0 16px;">Imagine this connected to your actual Woodpecker feeds.</p>
    <p style="color:#a7f3d0;font-size:13px;margin:0;">Reply to schedule a 30-minute technical walkthrough.</p>
  </td></tr>
  </table>
</td></tr>
<tr><td style="padding:24px 40px;background:#f8fafc;border-top:1px solid #e2e8f0;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr>
    <td style="color:#94a3b8;font-size:12px;"><strong style="color:#475569;">Sloe Labs</strong> — AI Operations<br>Built on SLOE OS | Powered by Claude</td>
    <td style="text-align:right;color:#94a3b8;font-size:11px;">Prototype report from demo data.<br>Production connects to live sensor feeds.</td>
  </tr>
  </table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return template;
}

// ---- METHODIST ----
async function buildMethodistEmail(): Promise<string> {
  const [departments, alerts] = await Promise.all([
    supabaseQuery('houston_methodist_departments', 'select=*'),
    supabaseQuery('houston_methodist_alerts', 'select=*')
  ]);

  const now = new Date();
  const date = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const timestamp = now.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  const avgAdoption = departments.reduce((s: number, d: any) => s + (parseFloat(d.adoption_rate) || 0), 0) / (departments.length || 1);
  const totalHours = departments.reduce((s: number, d: any) => s + (parseFloat(d.docs_hours_saved) || 0), 0);
  const annualSavings = totalHours * 12;
  const atRisk = departments.filter((d: any) => d.risk_level === 'high');
  const atRiskCount = atRisk.length;
  const avgHoursSaved = totalHours / (departments.length || 1);
  const potentialSavings = atRiskCount * avgHoursSaved * 12;
  const upliftPct = atRiskCount > 0 ? ((potentialSavings / (annualSavings || 1)) * 100).toFixed(0) + '%' : '0%';

  const trendIcon = (t: string) => t === 'increasing' ? '↑' : t === 'declining' ? '↓' : '→';
  const riskColor = (r: string) => r === 'high' ? '#ef4444' : r === 'medium' ? '#eab308' : '#22c55e';
  const riskBg = (r: string) => r === 'high' ? '#fef2f2' : r === 'medium' ? '#fef9c3' : '#f0fdf4';

  const deptRows = departments.map((d: any) => `<tr style="background:${riskBg(d.risk_level)};">
  <td style="padding:10px 12px;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${d.name}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;font-weight:600;color:#0f172a;border-bottom:1px solid #f1f5f9;">${(parseFloat(d.adoption_rate) || 0).toFixed(1)}%</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${trendIcon(d.trend)}</td>
  <td style="padding:10px 12px;text-align:center;font-size:12px;font-weight:600;color:${riskColor(d.risk_level)};border-bottom:1px solid #f1f5f9;text-transform:uppercase;">${d.risk_level || 'low'}</td>
</tr>`).join('\n');

  const atRiskCards = atRisk.length === 0
    ? '<p style="color:#22c55e;font-size:13px;">✓ No high-risk departments</p>'
    : atRisk.map((d: any) => `<table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #fca5a5;border-radius:6px;margin-bottom:8px;background:#fef2f2;">
  <tr>
    <td style="padding:14px 16px;border-left:4px solid #ef4444;">
      <div style="color:#dc2626;font-size:14px;font-weight:600;">${d.name}</div>
      <div style="color:#991b1b;font-size:12px;margin-top:4px;">Adoption: ${(parseFloat(d.adoption_rate) || 0).toFixed(1)}% | Trend: ${d.trend} | ${d.docs_hours_saved || 0} hrs/mo saved</div>
      ${d.flag_reason ? `<div style="color:#7f1d1d;font-size:12px;margin-top:4px;font-style:italic;">Issue: ${d.flag_reason}</div>` : ''}
    </td>
  </tr>
</table>`).join('\n');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:32px 16px;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
<tr><td style="background:linear-gradient(135deg,#0f172a 0%,#1e3a5f 100%);padding:40px 40px 32px;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr><td style="color:#94a3b8;font-size:11px;letter-spacing:2px;text-transform:uppercase;font-weight:600;">AI Adoption Intelligence</td></tr>
  <tr><td style="color:#ffffff;font-size:28px;font-weight:700;padding-top:8px;line-height:1.2;">Houston Methodist<br>Ambience Deployment Report</td></tr>
  <tr><td style="color:#64748b;font-size:13px;padding-top:12px;">Generated ${date} | Data as of ${timestamp}</td></tr>
  </table>
</td></tr>
<tr><td style="padding:0;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr>
    <td width="33%" style="background:#f0fdf4;padding:20px;text-align:center;border-bottom:3px solid #22c55e;"><div style="color:#15803d;font-size:28px;font-weight:700;">${avgAdoption.toFixed(1)}%</div><div style="color:#166534;font-size:11px;text-transform:uppercase;letter-spacing:1px;margin-top:4px;">System-Wide Adoption</div></td>
    <td width="33%" style="background:#fef2f2;padding:20px;text-align:center;border-bottom:3px solid #ef4444;"><div style="color:#dc2626;font-size:28px;font-weight:700;">${atRiskCount}</div><div style="color:#991b1b;font-size:11px;text-transform:uppercase;letter-spacing:1px;margin-top:4px;">At-Risk Departments</div></td>
    <td width="34%" style="background:#eff6ff;padding:20px;text-align:center;border-bottom:3px solid #3b82f6;"><div style="color:#2563eb;font-size:28px;font-weight:700;">${fmt(Math.round(totalHours))}</div><div style="color:#1e40af;font-size:11px;text-transform:uppercase;letter-spacing:1px;margin-top:4px;">Hours Saved / Month</div></td>
  </tr>
  </table>
</td></tr>
<tr><td style="padding:32px 40px 16px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Department Adoption Overview</h2>
  <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <tr style="background:#f8fafc;">
      <th style="padding:10px 12px;text-align:left;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Department</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Adoption</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Trend</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Risk</th>
    </tr>
    ${deptRows}
  </table>
</td></tr>
<tr><td style="padding:16px 40px 32px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Departments Requiring Intervention</h2>
  ${atRiskCards}
</td></tr>
<tr><td style="padding:0 40px 32px;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0f9ff;border-radius:8px;padding:24px;border:1px solid #bae6fd;">
  <tr><td>
    <h3 style="color:#0369a1;font-size:16px;font-weight:600;margin:0 0 8px;">Estimated Annual ROI</h3>
    <p style="color:#0c4a6e;font-size:14px;margin:0;line-height:1.6;">
      At current adoption rates, Ambience is saving approximately <strong>${fmt(Math.round(annualSavings))} hours</strong> annually in documentation time across all departments.
      Achieving 90%+ adoption system-wide could increase this by an estimated <strong>${fmt(Math.round(potentialSavings))} additional hours</strong> — a ${upliftPct} improvement.
    </p>
  </td></tr>
  </table>
</td></tr>
<tr><td style="padding:0 40px 40px;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0f172a;border-radius:8px;padding:24px;">
  <tr><td style="text-align:center;">
    <p style="color:#94a3b8;font-size:14px;margin:0 0 12px;">This report was generated by an AI operations agent in under 60 seconds.</p>
    <p style="color:#ffffff;font-size:16px;font-weight:600;margin:0 0 16px;">Ready to deploy this for your organization?</p>
    <p style="color:#64748b;font-size:13px;margin:0;">Reply to this email or schedule a 30-minute walkthrough.</p>
  </td></tr>
  </table>
</td></tr>
<tr><td style="padding:24px 40px;background:#f8fafc;border-top:1px solid #e2e8f0;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr>
    <td style="color:#94a3b8;font-size:12px;"><strong style="color:#475569;">Sloe Labs</strong> — AI Operations<br>Built on SLOE OS | Powered by Claude</td>
    <td style="text-align:right;color:#94a3b8;font-size:11px;">This is a prototype report generated<br>from publicly available data.</td>
  </tr>
  </table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return html;
}

// ---- SUPERGIRLS ----
async function buildSupergirlsEmail(): Promise<string> {
  const [impact, donors, grants] = await Promise.all([
    supabaseQuery('houston_supergirls_impact', 'select=*'),
    supabaseQuery('houston_supergirls_donors', 'select=*'),
    supabaseQuery('houston_supergirls_grants', 'select=*')
  ]);

  const now = new Date();
  const date = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const timestamp = now.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  const totalGirls = impact.reduce((s: number, d: any) => s + (parseInt(d.girls_enrolled) || 0), 0);
  const totalStem = impact.reduce((s: number, d: any) => s + (parseInt(d.pursuing_stem) || 0), 0);
  const totalGrad = impact.reduce((s: number, d: any) => s + (parseInt(d.graduated) || 0), 0);
  const stemRate = totalGirls > 0 ? ((totalStem / totalGirls) * 100).toFixed(1) + '%' : '0%';
  const gradRate = totalGirls > 0 ? ((totalGrad / totalGirls) * 100).toFixed(1) + '%' : '0%';
  const activeGrants = grants.filter((g: any) => g.status === 'active');
  const grantRevenue = activeGrants.reduce((s: number, g: any) => s + (parseFloat(g.amount) || 0), 0);

  const districtRows = impact.map((d: any) => `<tr>
  <td style="padding:10px 12px;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${d.district || d.name}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${d.girls_enrolled || 0}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${d.graduated || 0}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${d.pursuing_stem || 0}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${d.college_bound || 0}</td>
</tr>`).join('\n');

  const engagColor = (e: string) => e === 'high' ? '#22c55e' : e === 'medium' ? '#eab308' : '#ef4444';
  const donorRows = donors.map((d: any) => `<tr>
  <td style="padding:10px 12px;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">${d.name}</td>
  <td style="padding:10px 12px;text-align:center;font-size:13px;color:#0f172a;border-bottom:1px solid #f1f5f9;">$${fmtMoney(parseFloat(d.total_given) || 0)}</td>
  <td style="padding:10px 12px;text-align:center;font-size:12px;font-weight:600;color:${d.status === 'active' ? '#22c55e' : '#ef4444'};border-bottom:1px solid #f1f5f9;text-transform:uppercase;">${d.status}</td>
  <td style="padding:10px 12px;text-align:center;font-size:12px;font-weight:600;color:${engagColor(d.engagement_level)};border-bottom:1px solid #f1f5f9;text-transform:uppercase;">${d.engagement_level || 'N/A'}</td>
</tr>`).join('\n');

  const urgencyColor = (u: string) => u === 'high' ? '#ef4444' : u === 'medium' ? '#eab308' : '#22c55e';
  const grantCards = grants.map((g: any) => `<table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e9d5ff;border-radius:6px;margin-bottom:8px;background:#faf5ff;">
  <tr>
    <td style="padding:14px 16px;border-left:4px solid #a855f7;">
      <table width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td style="color:#7c3aed;font-size:14px;font-weight:600;">${g.name}</td>
        <td style="text-align:right;color:${urgencyColor(g.renewal_urgency || 'low')};font-size:12px;font-weight:600;text-transform:uppercase;">${g.renewal_urgency || 'low'} urgency</td>
      </tr>
      <tr>
        <td colspan="2" style="color:#6b21a8;font-size:12px;padding-top:4px;">$${fmtMoney(parseFloat(g.amount) || 0)} | Status: ${g.status} | Renewal: ${g.renewal_date || 'TBD'}</td>
      </tr>
      </table>
    </td>
  </tr>
</table>`).join('\n');

  const insight = await geminiInsight(
    `You are a nonprofit impact analyst. SUPERGirls SHINE Foundation serves ${totalGirls} girls, with ${stemRate} pursuing STEM, ${gradRate} graduation rate, and $${fmtMoney(grantRevenue)} in active grants. Write exactly 2 sentences: one about program impact strength and one specific funding recommendation.`
  );

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:32px 16px;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
<tr><td style="background:linear-gradient(135deg,#581c87 0%,#7c3aed 50%,#a855f7 100%);padding:40px 40px 32px;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr><td style="color:#e9d5ff;font-size:11px;letter-spacing:2px;text-transform:uppercase;font-weight:600;">Impact Analytics &amp; Grant Intelligence</td></tr>
  <tr><td style="color:#ffffff;font-size:28px;font-weight:700;padding-top:8px;line-height:1.2;">SUPERGirls SHINE Foundation<br>Impact Report</td></tr>
  <tr><td style="color:#d8b4fe;font-size:13px;padding-top:12px;">Generated ${date} | Data as of ${timestamp}</td></tr>
  </table>
</td></tr>
<tr><td style="padding:0;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr>
    <td width="25%" style="background:#faf5ff;padding:16px;text-align:center;border-bottom:3px solid #a855f7;"><div style="color:#7c3aed;font-size:24px;font-weight:700;">${totalGirls}</div><div style="color:#6b21a8;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Girls Served</div></td>
    <td width="25%" style="background:#f0fdf4;padding:16px;text-align:center;border-bottom:3px solid #22c55e;"><div style="color:#15803d;font-size:24px;font-weight:700;">${gradRate}</div><div style="color:#166534;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Graduation Rate</div></td>
    <td width="25%" style="background:#eff6ff;padding:16px;text-align:center;border-bottom:3px solid #3b82f6;"><div style="color:#2563eb;font-size:24px;font-weight:700;">${stemRate}</div><div style="color:#1e40af;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Pursuing STEM</div></td>
    <td width="25%" style="background:#fefce8;padding:16px;text-align:center;border-bottom:3px solid #eab308;"><div style="color:#a16207;font-size:24px;font-weight:700;">$${fmtMoney(grantRevenue)}</div><div style="color:#854d0e;font-size:10px;text-transform:uppercase;letter-spacing:1px;margin-top:2px;">Active Grants</div></td>
  </tr>
  </table>
</td></tr>
<tr><td style="padding:32px 40px 16px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Impact Across Districts</h2>
  <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <tr style="background:#f8fafc;">
      <th style="padding:10px 12px;text-align:left;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">District</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Enrolled</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Graduated</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">STEM</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">College</th>
    </tr>
    ${districtRows}
  </table>
</td></tr>
<tr><td style="padding:16px 40px 16px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Donor Health Overview</h2>
  <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <tr style="background:#f8fafc;">
      <th style="padding:10px 12px;text-align:left;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Donor</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Total Given</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Status</th>
      <th style="padding:10px 12px;text-align:center;font-size:12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Engagement</th>
    </tr>
    ${donorRows}
  </table>
</td></tr>
<tr><td style="padding:16px 40px 16px;">
  <h2 style="color:#0f172a;font-size:18px;font-weight:600;margin:0 0 16px;">Grant Portfolio</h2>
  ${grantCards}
</td></tr>
<tr><td style="padding:0 40px 32px;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#faf5ff;border-radius:8px;padding:24px;border:1px solid #e9d5ff;">
  <tr><td>
    <h3 style="color:#7c3aed;font-size:16px;font-weight:600;margin:0 0 8px;">AI Insight</h3>
    <p style="color:#581c87;font-size:14px;margin:0;line-height:1.6;">${insight}</p>
  </td></tr>
  </table>
</td></tr>
<tr><td style="padding:0 40px 40px;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#581c87;border-radius:8px;padding:24px;">
  <tr><td style="text-align:center;">
    <p style="color:#e9d5ff;font-size:14px;margin:0 0 12px;">This report was generated by an AI impact agent from live program data.</p>
    <p style="color:#ffffff;font-size:16px;font-weight:600;margin:0 0 16px;">Imagine every grant renewal drafted automatically with real outcome data.</p>
    <p style="color:#d8b4fe;font-size:13px;margin:0;">Reply to schedule a walkthrough of the full impact platform.</p>
  </td></tr>
  </table>
</td></tr>
<tr><td style="padding:24px 40px;background:#f8fafc;border-top:1px solid #e2e8f0;">
  <table width="100%" cellpadding="0" cellspacing="0">
  <tr>
    <td style="color:#94a3b8;font-size:12px;"><strong style="color:#475569;">Sloe Labs</strong> — AI Operations<br>Built on SLOE OS | Powered by Claude</td>
    <td style="text-align:right;color:#94a3b8;font-size:11px;">Prototype report from program data.<br>Production connects to live enrollment systems.</td>
  </tr>
  </table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return html;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).end();
  }

  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { target, email, recipientName } = req.body || {};

  if (!target || !email) {
    return res.status(400).json({ error: 'target and email required' });
  }

  const subjects: Record<string, string> = {
    earti: `EARTI™ Intelligence Report — ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`,
    methodist: `Houston Methodist AI Adoption Report — ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`,
    supergirls: `SUPERGirls SHINE Impact Report — ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`
  };

  let html: string;
  try {
    if (target === 'earti') html = await buildEartiEmail();
    else if (target === 'methodist') html = await buildMethodistEmail();
    else if (target === 'supergirls') html = await buildSupergirlsEmail();
    else return res.status(400).json({ error: 'Unknown target. Use: earti, methodist, supergirls' });
  } catch (err: any) {
    console.error('Build error:', err);
    return res.status(500).json({ error: 'Failed to build report', details: err.message });
  }

  // Send via Resend
  const resendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: 'Ion Reports <reports@sloelabs.com>',
      to: [email],
      subject: subjects[target],
      html
    })
  });

  const resendData: any = await resendRes.json();

  if (!resendRes.ok) {
    console.error('Resend error:', resendData);
    return res.status(500).json({ error: 'Failed to send email', details: resendData });
  }

  return res.status(200).json({ success: true, id: resendData.id });
}
