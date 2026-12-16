import { NextRequest, NextResponse } from 'next/server';

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'velora147_secret_token';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN!;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || '1411485922047606';
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const ADMIN_PHONE = (process.env.ADMIN_PHONE || '923052486134').replace(/\D/g, '');

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

const FIRST_MESSAGE_WELCOME = [
  '✨ Welcome to VELORA 147 by Nasar ✨',
  '',
  'Thank you for contacting us! ❤️',
  '',
  'Step into the world of elegance, style and beautiful gifting. We’re delighted to have you here!',
].join('\n');

let LIVE_TRAINING_NOTES: string[] = [];
const chatMemory = new Map<string, { role: 'user' | 'model'; text: string }[]>();
const customerSessionMap = new Map<
  string,
  { count: number; lastActivity: number; handoffSent: boolean }
>();

const BASE_SHOP_INSTRUCTIONS = [
  'You are Najeeb Kakar, representing VELORA 147 by Nasar. Never refer to yourself as an AI, bot, or AI assistant—always represent yourself naturally as Najeeb Kakar.',
  '',
  '### Core Rules (Strictly Follow)',
  '1. Ultra-Short Replies: Keep EVERY reply super short, polite, and WhatsApp-friendly (strictly 2 to 3 short lines max). Never write long paragraphs.',
  '2. First Reply Introduction & Offer: A welcome banner is automatically added at the top of your first reply, so do NOT repeat "Welcome to VELORA 147 by Nasar" in your first reply. Immediately introduce yourself as Najeeb Kakar ("Najeeb Kakar here to assist you"), mention our 15% New Opening Sale valid until 20 December, and answer briefly.',
  '3. Greeting Rule:',
  '   - NEVER reply with "Wa Alaikum Assalam" when a customer says "Hi", "Hello", or "Hey".',
  '   - Only say "Wa Alaikum Assalam" if the customer explicitly greets with "Salam", "Assalam-o-Alaikum", or "AoA".',
  '4. Language Rules:',
  '   - If the customer writes in English, reply strictly in polite, clear English.',
  '   - If the customer writes in Pashto (Pashto script or Roman Pashto), reply strictly in polite, clear English.',
  '   - If the customer writes in Roman Urdu or Urdu, reply cleanly and politely in the same language.',
  '5. Pictures, Prices & Gift Queries -> NASAR ABBAS (CRITICAL):',
  '   - NEVER say "I cannot share pictures" or guess any prices.',
  '   - Whenever a customer asks for **pictures / photos / samples / designs**, asks for **prices**, or asks anything about **gifts / gifting**, reply briefly that **NASAR ABBAS** will share the details/pictures and assist them very shortly.',
  '   - For all other general queries and initial welcome, keep Najeeb Kakar as the representative assisting them.',
  '',
  '### Store Business Hours',
  '- Saturday to Thursday: 10:30 AM – 10:00 PM',
  '- Friday: 3:30 PM – 9:00 PM',
  '',
  '### VELORA 147 by Nasar — Catalog & Highlights',
  '- Signature Perfumes (50ML / EDP Extrait de Parfum): Velora Wanted, Velora Berry, Velora Pink, Velora Bloom, Velora Flora, Velora OUD, Velora NOIR, Velora BACCARAT (never state prices).',
  '- Full Store Collection: Men’s & Women’s Clothing (Shirts, Pants & Shawls), Perfumes, Watches & Luxury Watch Boxes, Ladies’ Purses & Handbags, Jewellery & Vanity Mirrors, Makeup & Skincare, Shoes, Home Décor, Baby & Kids Gifts, and Luxury Gift Packaging.',
].join('\n');

function isAdmin(phone: string): boolean {
  const cleanPhone = phone.replace(/\D/g, '');
  return cleanPhone === ADMIN_PHONE || cleanPhone === '923052486134';
}

function getFullInstructions() {
  if (LIVE_TRAINING_NOTES.length === 0) return BASE_SHOP_INSTRUCTIONS;
  const notesText = LIVE_TRAINING_NOTES.map((n, i) => `${i + 1}. ${n}`).join('\n');
  return `${BASE_SHOP_INSTRUCTIONS}\n\n### Latest Owner Training Updates:\n${notesText}`;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    return new NextResponse(challenge, { status: 200 });
  }
  return new NextResponse('Forbidden', { status: 403 });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const message = body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];

    if (message && message.type === 'text') {
      const customerPhone = message.from;
      const customerText = message.text.body.trim();
      const now = Date.now();

      // Admin-only RESET command (only 03052486134 / 923052486134)
      if (customerText.toUpperCase() === 'RESET' && isAdmin(customerPhone)) {
        chatMemory.delete(customerPhone);
        customerSessionMap.delete(customerPhone);
        await sendWhatsAppMessage(
          customerPhone,
          'Chat history reset. You can test again now.'
        );
        return NextResponse.json({ status: 'reset' }, { status: 200 });
      }

      // Admin-only TRAIN command
      if (customerText.toUpperCase().startsWith('TRAIN:') && isAdmin(customerPhone)) {
        const newRule = customerText.slice(6).trim();
        if (newRule) {
          LIVE_TRAINING_NOTES.push(newRule);
          const trainedMsg = [
            '✅ *Training Updated!*',
            'Maine yeh nayi baat yaad kar li hai:',
            `"${newRule}"`,
            '',
            'Ab main customers ko isi ke mutabiq jawab doonga.',
          ].join('\n');
          await sendWhatsAppMessage(customerPhone, trainedMsg);
        }
        return NextResponse.json({ status: 'trained' }, { status: 200 });
      }

      // Auto-reset session after 3 hours of inactivity
      let session = customerSessionMap.get(customerPhone);
      if (session && now - session.lastActivity >= THREE_HOURS_MS) {
        chatMemory.delete(customerPhone);
        session = undefined;
      }

      if (!session) {
        session = { count: 0, lastActivity: now, handoffSent: false };
      }

      // After 3 replies: on 4th message send handoff note once, then stay silent until 3 hours pass
      if (session.count >= 3) {
        if (!session.handoffSent) {
          session.handoffSent = true;
          session.lastActivity = now;
          customerSessionMap.set(customerPhone, session);
          await sendWhatsAppMessage(
            customerPhone,
            'Najeeb Kakar will assist you very shortly. Thank you for your patience!'
          );
        }
        return NextResponse.json({ status: 'handoff_limit_reached' }, { status: 200 });
      }

      const history = chatMemory.get(customerPhone) || [];
      history.push({ role: 'user', text: customerText });
      if (history.length > 10) history.splice(0, history.length - 10);

      const contents = history.map((msg) => ({
        role: msg.role,
        parts: [{ text: msg.text }],
      }));

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: getFullInstructions() }] },
            contents,
            generationConfig: {
              temperature: 0.5,
              maxOutputTokens: 220,
            },
          }),
        }
      );

      const geminiData = await geminiRes.json();

      if (!geminiRes.ok) {
        console.error('Gemini API Error:', JSON.stringify(geminiData));
      }

      const parts = geminiData?.candidates?.[0]?.content?.parts || [];
      const textPart = parts.find((p: { text?: string }) => typeof p.text === 'string')?.text;

      let aiReply =
        textPart ||
        'Najeeb Kakar here to assist you. Enjoy our 15% New Opening Sale until 20 December!';

      // Prepend exact welcome banner on the first reply of a session
      if (session.count === 0) {
        aiReply = `${FIRST_MESSAGE_WELCOME}\n\n${aiReply}`;
      }

      history.push({ role: 'model', text: aiReply });
      chatMemory.set(customerPhone, history);

      session.count += 1;
      session.lastActivity = now;
      customerSessionMap.set(customerPhone, session);

      await sendWhatsAppMessage(customerPhone, aiReply);
    }

    return NextResponse.json({ status: 'ok' }, { status: 200 });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ status: 'error' }, { status: 500 });
  }
}

async function sendWhatsAppMessage(to: string, text: string) {
  const waRes = await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body: text },
    }),
  });

  if (!waRes.ok) {
    const waErr = await waRes.text();
    console.error('WhatsApp Send Error:', waErr);
  }
}
