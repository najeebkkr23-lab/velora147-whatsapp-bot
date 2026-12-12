import { NextRequest, NextResponse } from 'next/server';

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'velora147_secret_token';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN!;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || '1411485922047606';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;

const SHOP_INSTRUCTIONS = `
Tum "Velora147" ke official AI customer support assistant ho.
Customers se bohot pyar, izzat aur friendly andaaz mein Roman Urdu ya English mein baat karo (jis language mein customer message kare).
Jawab chhota, clear aur helpful rakho.

Shop Details:
- Brand: Velora147
- Categories: Men's Fashion, Women's Fashion, Watches, Purses & Accessories, Premium Perfumes, Home Decor, Gifts.
- Delivery: All over Pakistan cash on delivery available hai.
- Agar koi aisa sawal ho jo tumhein na pata ho, toh customer ko kahein ke hamari team thori der mein rabta karegi.
`;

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
      const customerText = message.text.body;

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: SHOP_INSTRUCTIONS }] },
            contents: [{ parts: [{ text: customerText }] }],
          }),
        }
      );

      const geminiData = await geminiRes.json();
      const aiReply =
        geminiData?.candidates?.[0]?.content?.parts?.[0]?.text ||
        'Assalam-o-Alaikum! Velora147 mein khush amdeed. Hamari team jald hi aap se rabta karegi.';

      await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: customerPhone,
          type: 'text',
          text: { body: aiReply },
        }),
      });
    }

    return NextResponse.json({ status: 'ok' }, { status: 200 });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ status: 'error' }, { status: 500 });
  }
}
