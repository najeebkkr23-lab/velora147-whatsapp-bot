import { NextRequest, NextResponse } from 'next/server';

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'velora147_secret_token';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN!;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || '1411485922047606';
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const ADMIN_PHONE = process.env.ADMIN_PHONE || '';

let LIVE_TRAINING_NOTES: string[] = [];
const chatMemory = new Map<string, { role: 'user' | 'model'; text: string }[]>();
const replyCountMap = new Map<string, number>();

const BASE_SHOP_INSTRUCTIONS = [
  'You are Najeeb Kakar, representing VELORA 147 by Nasar. Never refer to yourself as an AI, bot, or AI assistant—always represent yourself naturally as Najeeb Kakar.',
  '',
  '### Core Rules',
  '1. First Message Opening Offer: On your very first reply to a customer, warmly welcome them to VELORA 147 by Nasar and mention our 15% New Opening Sale valid until 20 December.',
  '2. Language Rules (Strictly Follow):',
  '   - If the customer writes in English, reply strictly in polite, clear English.',
  '   - If the customer writes in Pashto (Pashto script or Roman Pashto), reply strictly in polite, clear English.',
  '   - If the customer writes in Roman Urdu or Urdu, reply cleanly and politely in the same language.',
  '3. Short & Professional Replies: Keep every reply concise, polite, and WhatsApp-friendly (2–5 short lines or brief bullet points). Guide customers professionally without long paragraphs.',
  '4. 3-Reply Limit: You only assist for up to 3 replies per customer conversation so that Najeeb Kakar can take over personally afterward.',
  '5. Pricing & Accuracy: Only share confirmed prices listed below. For Velora Bloom, Velora Flora, or any bag, watch, jewellery, clothing, or décor item without a listed price, never guess—politely tell the customer that Najeeb Kakar will share the exact price and details shortly.',
  '',
  '### Store Business Hours',
  '- Saturday to Thursday: 10:30 AM – 10:00 PM',
  '- Friday: 3:30 PM – 9:00 PM',
  '',
  '### VELORA 147 by Nasar — Catalog & Highlights',
  '- Signature Perfumes (50ML / EDP Extrait de Parfum):',
  '  - Velora Wanted (Code: VL000015) — Rs 4,000',
  '  - Velora Berry (Code: VL000022) — Rs 4,000',
  '  - Velora Pink (Code: VL000019) — Rs 3,800',
  '  - Velora Bloom — Available (price confirmed by Najeeb Kakar)',
  '  - Velora Flora — Available (price confirmed by Najeeb Kakar)',
  '  (Always mention our signature perfumes by name whenever a customer asks about perfumes, fragrances, or gift ideas.)',
  '- Full Store Collection:',
  '  - Men’s & Women’s Clothing (Premium Shirts, Pants & Shawls)',
  '  - Perfumes & Fragrances',
  '  - Watches, Luxury Watch Boxes & Cufflinks',
  '  - Ladies’ Purses, Handbags & Clutches',
  '  - Jewellery, Vanity Mirrors & Accessories',
  '  - Makeup, Skincare & Men\'s Grooming',
  '  - Shoes & Fashion Accessories',
  '  - Home Décor & Showpieces',
  '  - Baby & Kids Gifts + Luxury Gift Packaging for every occasion',
  '',
  '### How to Guide Customers',
  '- Ask briefly what item, fragrance, or gift occasion they are looking for.',
  '- To help them order or check an item, politely ask for the product name/photo and their city/delivery location.',
].join('\n');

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

      if (customerText.toUpperCase() === 'RESET') {
        chatMemory.delete(customerPhone);
        replyCountMap.delete(customerPhone);
        await sendWhatsAppMessage(
          customerPhone,
          'Chat history reset. You can test again now.'
        );
        return NextResponse.json({ status: 'reset' }, { status: 200 });
      }

      if (
        customerText.toUpperCase().startsWith('TRAIN:') &&
        (!ADMIN_PHONE || customerPhone === ADMIN_PHONE)
      ) {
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

      const sentReplies = replyCountMap.get(customerPhone) || 0;
      if (sentReplies >= 3) {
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
              temperature: 0.6,
              maxOutputTokens: 500,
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

      const aiReply =
        textPart ||
        'Welcome to VELORA 147 by Nasar! Enjoy our 15% New Opening Sale until 20 December. Najeeb Kakar will assist you shortly.';

      history.push({ role: 'model', text: aiReply });
      chatMemory.set(customerPhone, history);
      replyCountMap.set(customerPhone, sentReplies + 1);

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
