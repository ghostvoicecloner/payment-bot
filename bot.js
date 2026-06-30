const { google } = require('googleapis');
const puppeteer = require('puppeteer');
const express = require('express');

// ─── Config ───
const GMAIL_USER = 'nnadededelight@gmail.com';
const POLL_INTERVAL = 60 * 1000; // 1 minute
const PROXY_URL = 'http://localhost:3000/confirm'; // we'll also start a proxy server inside

// ─── OAuth Setup (simplified – use your credentials) ───
// For a production bot, you'd store tokens securely.
// For now, we'll use the Gmail API with a service account or OAuth client.
// To keep it simple, we'll use the "googleapis" library with a refresh token.
// But you can also use the simpler "gmail-token" package.
// We'll include a placeholder – you need to generate OAuth credentials from Google Cloud Console.

const oAuth2Client = new google.auth.OAuth2(
  process.env.CLIENT_ID,
  process.env.CLIENT_SECRET,
  process.env.REDIRECT_URI
);
oAuth2Client.setCredentials({
  refresh_token: process.env.REFRESH_TOKEN
});

const gmail = google.gmail({ version: 'v1', auth: oAuth2Client });

// ─── Puppeteer Proxy ───
async function callConfirm(reference, amount, sender) {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  const page = await browser.newPage();
  const url = `https://fedexdelivery.page.gd/shop/api.php?action=manual_confirm&reference=${encodeURIComponent(reference)}&amount=${encodeURIComponent(amount)}&sender=${encodeURIComponent(sender || 'Bot')}`;
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
  const body = await page.evaluate(() => document.body.innerText);
  await browser.close();
  return body;
}

// ─── Check Emails ───
async function checkEmails() {
  try {
    const res = await gmail.users.messages.list({
      userId: 'me',
      q: 'subject:Payment OR body:TRK is:unread',
      maxResults: 5
    });
    const messages = res.data.messages || [];
    for (const msg of messages) {
      const msgData = await gmail.users.messages.get({
        userId: 'me',
        id: msg.id
      });
      const parts = msgData.data.payload.parts || [];
      let bodyText = '';
      for (const part of parts) {
        if (part.mimeType === 'text/plain') {
          bodyText = Buffer.from(part.body.data, 'base64').toString('utf8');
          break;
        }
      }
      const subject = msgData.data.payload.headers.find(h => h.name === 'Subject')?.value || '';
      const from = msgData.data.payload.headers.find(h => h.name === 'From')?.value || '';
      const fullText = subject + '\n' + bodyText;

      // Extract reference & amount
      const refMatch = fullText.match(/(TRK\d{12})/);
      const amountMatch = fullText.match(/(?:₦|NGN|N)\s*(\d+)/);
      if (refMatch && amountMatch) {
        const ref = refMatch[1];
        const amount = amountMatch[1];
        const result = await callConfirm(ref, amount, from);
        console.log(`✅ Confirmed ${ref} – ${result}`);
        // Mark email as read
        await gmail.users.messages.modify({
          userId: 'me',
          id: msg.id,
          requestBody: { removeLabelIds: ['UNREAD'] }
        });
      }
    }
  } catch (err) {
    console.error('Error checking emails:', err);
  }
}

// ─── Express Server (just for Render health checks) ───
const app = express();
app.get('/', (req, res) => res.send('Payment bot is running'));

app.listen(process.env.PORT || 3000, () => {
  console.log('Bot server listening on port', process.env.PORT || 3000);
  // Start polling
  setInterval(checkEmails, POLL_INTERVAL);
  // Run once immediately
  checkEmails();
});
