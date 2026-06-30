const { google } = require('googleapis');
const puppeteer = require('puppeteer');
const express = require('express');

// ─── Load credentials from Environment Variables (SAFE) ───
const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.CLIENT_SECRET;
const REFRESH_TOKEN = process.env.REFRESH_TOKEN;
const GMAIL_USER = process.env.GMAIL_USER || 'nnadededelight@gmail.com';
const POLL_INTERVAL = 60 * 1000;

if (!CLIENT_ID || !CLIENT_SECRET || !REFRESH_TOKEN) {
  console.error('❌ Missing required environment variables: CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN');
  process.exit(1);
}

// ─── OAuth Setup ───
const oAuth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, 'https://developers.google.com/oauthplayground');
oAuth2Client.setCredentials({ refresh_token: REFRESH_TOKEN });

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

      const refMatch = fullText.match(/(TRK\d{12})/);
      const amountMatch = fullText.match(/(?:₦|NGN|N)\s*(\d+)/);
      if (refMatch && amountMatch) {
        const ref = refMatch[1];
        const amount = amountMatch[1];
        const result = await callConfirm(ref, amount, from);
        console.log(`✅ Confirmed ${ref} – ${result}`);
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

// ─── Express Server ───
const app = express();
app.get('/', (req, res) => res.send('Payment bot is running'));

app.listen(process.env.PORT || 3000, () => {
  console.log('Bot server listening on port', process.env.PORT || 3000);
  setInterval(checkEmails, POLL_INTERVAL);
  checkEmails();
});
