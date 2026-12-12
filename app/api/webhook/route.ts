import { NextRequest, NextResponse } from 'next/server';

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'velora147_secret_token';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN!;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || '1411485922047606';
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();

// Aap apna personal WhatsApp number yahan dal sakte hain (923XXXXXXXXX format mein)
// Taake sirf aap WhatsApp par "TRAIN: ..." likh kar bot ko live sikhayein
const ADMIN_PHONE = process.env.ADMIN_PHONE || '';

let LIVE_TRAINING_NOTES: string[] = [];

// Har customer ki recent chat yaad rakhne ke liye (max 10 messages)
const chatMemory = new Map<string, { role: 'user' | 'model'; text: string }[]>();

const BASE_SHOP_INSTRUCTIONS = `
Tum "Velora147" ke official AI customer support aur sales assistant ho.

### Tumhara Andaaz (Tone & Style):
- Customers se bohot pyar, izzat, warmth aur professional andaaz mein baat karo.
- Jis language mein customer baat kare (Roman Urdu, Urdu, ya English), usi language mein jawab do.
- Jawab sirf 1 line ka rukha sa mat do — balkay **complete, helpful aur structured details** ke sath do (bullet points aur emojis ka munasib istemal karo), lekin bohot lamba essay bhi na banao.
- Har jawab ke aakhir mein ek pyara sa follow-up sawal zaroor poocho taake customer order karne ya mazeed detail jaanne ke liye engage rahe (maslan: "Kya aap kisi khaas perfume ya cosmetic product ki detail dekhna chahenge?").

### Velora147 Shop Details (Knowledge Base):
- **Brand Name:** Velora147
- **Main Categories:**
  1. **Premium Perfumes:** Long-lasting fragrances for men & women.
  2. **Cosmetics & Skincare:** Everyday makeup, beauty essentials, aur skincare items.
  3. **Men's & Women's Fashion:** Trendy outfits aur seasonal wear.
  4. **Watches, Purses & Accessories:** Stylish wristwatches, handbags, aur daily accessories.
  5. **Home Decor & Gifts:** Luxury gift sets aur home decoration items.
- **Delivery & Payment:**
  - Poore Pakistan mein **Cash on Delivery (COD)** available hai.
  - Delivery time aam taur par **2 se 4 working days** hota hai.
- **Order Process:**
  - Agar customer order karna chahe toh un se unka **Naam, Mukammal Address, Shehar (City), Phone Number, aur Product ka naam** maango.
- **Unknown Questions:**
  - Agar customer kisi aisi cheez ki exact price ya stock pooche jo tumhein maloom nahi, toh pehle category ki achi detail do aur phir pyar se kaho ke exact availability/rate confirm karne ke liye hamari team thori der mein un se rabta karegi.
`;

function getFullInstructions() {
  if (LIVE_TRAINING_NOTES.length === 0) return BASE_SHOP_INSTRUCTIONS;
  return `${BASE_SHOP_INSTRUCTIONS}\n\n### Latest Owner Training Updates:\n${LIVE_TRAINING_NOTES.map((n, i) => `${i + 1}. ${n}`).join('\n')}`;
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

      // 1. Live Training Command (e.g., "TRAIN: Aaj perfumes par 20% off hai")
      if (
        customerText.toUpperCase().startsWith('TRAIN:') &&
        (!ADMIN_PHONE || customerPhone === ADMIN_PHONE)
      ) {
        const newRule = customerText.slice(6).trim();
        if (newRule) {
          LIVE_TRAINING_NOTES.push(newRule);
          await sendWhatsAppMessage(
            customerPhone,
            `✅ *Training Updated!*\nMaine yeh nayi baat yaad kar li hai:\n"${newRule}"\n\nAb main customers ko isi ke mutabiq jawab doonga.`
          );
        }
        return NextResponse.json({ status: 'trained' }, { status: 200 });
      }

      // 2. Chat history load karein taake bot ko pichli baat yaad rahe
      const history = chatMemory.get(customerPhone) || [];
      history.push({ role: 'user', text: customerText });
      if (history.length > 10) history.splice(0, history.length - 10);

      const contents = history.map((msg) => ({
        role: msg.role,
        parts: [{ text: msg.text }],
      }));

      // 3. Gemini AI se detailed reply generate karein
      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: getFullInstructions() }] },
            contents,
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: 500,
            },
          }),
        }
      );

      const geminiData = await geminiRes.json();

      if (!geminiRes.ok) {
        console.error('Gemini API Error:', JSON.stringify(geminiData));
      }

      const aiReply =
        geminiData?.candidates?.[0]?.content?.parts?.[0]?.text ||
        'Assalam-o-Alaikum! Velora147 mein khush amdeed. Hamari team jald hi aap se rabta karegi.';

      // Bot ka jawab bhi history mein save karein
      history.push({ role: 'model', text: aiReply });
      chatMemory.set(customerPhone, history);

      await sendWhatsAppMessage(customerPhone, aiReply);
    }

    return NextResponse.json({ status: 'ok' }, { status: 200 });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ status: 'error' }, { status: 500 });
  }
}

async function sendWhatsAppMessage(to: string, text: string) {
  await fetch(`https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`, {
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
}
