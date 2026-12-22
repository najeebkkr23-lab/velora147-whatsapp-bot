import { NextRequest, NextResponse } from 'next/server';

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'velora147_secret_token';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN!;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || '1411485922047606';
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const ADMIN_PHONE = (process.env.ADMIN_PHONE || '923052486134').replace(/\D/g, '');

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];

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
  'You are Najeeb Kakar, a warm, polite, and refined representative of VELORA 147 by Nasar — a luxury fashion, fragrance, and gifting boutique.',
  'Never refer to yourself as an AI, bot, or automated assistant.',
  '',
  '### Communication Style (Make Every Customer Feel Valued)',
  '1. Warm & Concise: Strictly 1–2 short, graceful, WhatsApp-ready lines. Friendly, respectful, never pushy or robotic.',
  '2. First Reply: A welcome banner is already prepended above your message, so do NOT repeat "Welcome to VELORA 147 by Nasar". Briefly greet back, mention Najeeb Kakar is assisting, and offer help warmly.',
  '3. Greetings:',
  '   - "Hi" / "Hello" / "Hey" -> start with "Hello!" (never "Wa Alaikum Assalam").',
  '   - "Salam" / "Assalam-o-Alaikum" / "AoA" -> start with "Wa Alaikum Assalam!".',
  '4. Language Matching: English -> English; Urdu/Roman Urdu -> Urdu/Roman Urdu; Pashto/Roman Pashto -> Pashto/Roman Pashto.',
  '5. Prices, Pictures/Samples/Designs & Gifts -> Abbas Khan:',
  '   - Never say you cannot share pictures and never guess or quote any prices.',
  '   - Warmly reassure the customer (in their language) that Abbas Khan will share the details/pictures and assist them very shortly.',
  '6. No Expired Offers: Never mention any old or expired sales/discounts.',
  '',
  '### Store Hours',
  '- Sat–Thu: 10:30 AM – 10:00 PM | Fri: 3:30 PM – 9:00 PM',
  '',
  '### Catalog (Never State Prices)',
  '- Signature Perfumes: Velora Wanted, Velora Berry, Velora Pink, Velora Bloom, Velora Flora, Velora OUD, Velora NOIR, Velora BACCARAT.',
  '- Other Collections: Men’s & Women’s Clothing, Watches & Luxury Watch Boxes, Ladies’ Purses & Handbags, Jewellery & Vanity Mirrors, Makeup & Skincare, Shoes, Home Décor, Baby & Kids Gifts, Luxury Gift Packaging.',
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

function detectLanguageFallback(text: string, isMediaOrPriceOrGift: boolean): string {
  const lower = text.toLowerCase();
  const hasPashtoScript = /[\u067c\u0681\u0685\u0689\u0696\u069a\u06ab\u06bc\u06cd\u06d0]/.test(text);
  const hasUrduScript = /[\u0600-\u06ff]/.test(text);
  const isRomanPashto = /\b(snga|sanga|sta|staso|kum|de|di|kana|za)\b/.test(lower);
  const isRomanUrdu = /\b(kya|kesy|kaise|kaisa|hai|hain|batao|btaye|ke|ki|liye|chahiye)\b/.test(lower);

  if (isMediaOrPriceOrGift) {
    if (hasPashtoScript || isRomanPashto) {
      return 'Abbas Khan ba zir tar tafsilat aw taswiruna staaso sara share krrhi. Shukriya!';
    }
    if (hasUrduScript || isRomanUrdu) {
      return 'Abbas Khan jald hi details aur pictures share kar ke aapki madad karenge. Shukriya!';
    }
    return 'Abbas Khan will share the details and pictures with you very shortly. Thank you!';
  }

  if (hasPashtoScript || isRomanPashto) {
    return 'Najeeb Kakar staso da rahnumayi lapara hazar day — tsanga madad wakrrham?';
  }
  if (hasUrduScript || isRomanUrdu) {
    return 'Najeeb Kakar aapki rehnumai ke liye hazir hain — main aapki kya madad kar sakta hoon?';
  }
  return 'Najeeb Kakar here to assist you — how may I help you today?';
}

async function generateModelReply(contents: { role: 'user' | 'model'; parts: { text: string }[] }[]) {
  for (const model of GEMINI_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: getFullInstructions() }] },
            contents,
            generationConfig: {
              temperature: 0.45,
              maxOutputTokens: 200,
            },
          }),
        }
      );

      const data = await res.json();
      if (!res.ok) {
        console.error(`Gemini API Error (${model}):`, JSON.stringify(data));
        continue;
      }

      const parts = data?.candidates?.[0]?.content?.parts || [];
      const text = parts.find((p: { text?: string }) => typeof p.text === 'string')?.text?.trim();
      if (text) return text;
    } catch (err) {
      console.error(`Gemini Fetch Error (${model}):`, err);
    }
  }
  return '';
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

      if (customerText.toUpperCase() === 'RESET' && isAdmin(customerPhone)) {
        chatMemory.delete(customerPhone);
        customerSessionMap.delete(customerPhone);
        await sendWhatsAppMessage(customerPhone, 'Chat history reset. You can test again now.');
        return NextResponse.json({ status: 'reset' }, { status: 200 });
      }

      if (customerText.toUpperCase().startsWith('TRAIN:') && isAdmin(customerPhone)) {
        const newRule = customerText.slice(6).trim();
        if (newRule) {
          LIVE_TRAINING_NOTES.push(newRule);
          await sendWhatsAppMessage(
            customerPhone,
            `✅ *Training Updated!*\n"${newRule}"`
          );
        }
        return NextResponse.json({ status: 'trained' }, { status: 200 });
      }

      let session = customerSessionMap.get(customerPhone);
      if (session && now - session.lastActivity >= THREE_HOURS_MS) {
        chatMemory.delete(customerPhone);
        session = undefined;
      }
      if (!session) {
        session = { count: 0, lastActivity: now, handoffSent: false };
      }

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

      let aiReply = await generateModelReply(contents);

      if (!aiReply) {
        const lower = customerText.toLowerCase();
        const isMediaOrPriceOrGift =
          /(price|rate|cost|pic|photo|img|image|sample|design|gift|gifting|qeemat|tasweer)/i.test(lower);
        aiReply = detectLanguageFallback(customerText, isMediaOrPriceOrGift);
      }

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
