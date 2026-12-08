// Vercel serverless function. Set DISCORD_WEBHOOK_URL in the Vercel project settings.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (!webhook) return res.status(503).json({ error: 'Discord webhook is not configured' });

  const name = String(req.body?.name || 'Unknown player').replace(/[\\r\\n\\t]/g, ' ').slice(0, 24);
  const code = String(req.body?.code || 'PUBLIC').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28) || 'PUBLIC';

  try {
    const response = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: `🟢 **Player joined Gilla Web Port**\\n**Player:** ${name}\\n**Room code:** ${code}`,
        allowed_mentions: { parse: [] }
      })
    });
    if (!response.ok) {
      const detail = await response.text();
      console.error('Discord webhook error:', response.status, detail);
      return res.status(502).json({ error: 'Discord rejected the notification' });
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Discord notification failed:', error);
    return res.status(502).json({ error: 'Could not reach Discord' });
  }
}
