import "dotenv/config";
import express from "express";
import Stripe from "stripe";
import OpenAI from "openai";
import { Resend } from "resend";
import pg from "pg";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.static(path.join(__dirname, "public")));

const required = ["STRIPE_SECRET_KEY","STRIPE_WEBHOOK_SECRET","OPENAI_API_KEY","RESEND_API_KEY","DATABASE_URL","SITE_URL","MAIL_FROM"];
const missing = required.filter(k => !process.env[k]);
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const pool = process.env.DATABASE_URL ? new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined
}) : null;

const PRODUCTS = {
  "お試しワンポイント鑑定": { price: 300, length: "約300〜500文字。今の状況への短いメッセージと、今日できる小さな行動を1つ。" },
  "1問・お悩み鑑定": { price: 500, length: "約500〜800文字。質問1つに焦点を当て、気持ちの整理と現実的な選択肢を示す。" },
  "テーマ別・個別鑑定": { price: 980, length: "約900〜1,300文字。選んだテーマを丁寧に読み解き、具体的な行動案を3つ。" },
  "総合運プレミアム鑑定": { price: 1980, length: "約1,500〜2,000文字。総合運、恋愛、仕事、金運、人間関係、今後の行動指針。" },
  "相性・関係性鑑定": { price: 2980, length: "約1,500〜2,000文字。二人の関係性、強み、すれ違いやすい点、対話のヒント。" }
};

async function ensureDb() {
  if (!pool) throw new Error("DATABASE_URL is not configured");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processed_stripe_events (
      event_id TEXT PRIMARY KEY,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}
app.get("/api/health", (_req,res) => res.json({ok:true, configured: missing.length===0, missing}));
app.use("/api/", rateLimit({windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false}));

app.post("/api/create-checkout-session", express.json({limit:"20kb"}), async (req,res) => {
  try {
    if (!stripe) return res.status(503).json({error:"決済設定が未完了です"});
    const { product, price, email, question, reader } = req.body || {};
    const item = PRODUCTS[product];
    if (!item || Number(price) !== item.price) return res.status(400).json({error:"商品情報が正しくありません"});
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:"メールアドレスを確認してください"});
    if (typeof question !== "string" || question.length > 1500) return res.status(400).json({error:"相談内容は1500文字以内で入力してください"});
    const safeReader = ["月詠（つくよみ）","愛莉（あいり）","玄真（げんしん）"].includes(reader) ? reader : "月詠（つくよみ）";
    const session = await stripe.checkout.sessions.create({
      mode:"payment",
      customer_email:email,
      line_items:[{price_data:{currency:"jpy",product_data:{name:product},unit_amount:item.price},quantity:1}],
      metadata:{product,question:question.slice(0,1500),reader:safeReader},
      success_url:`${process.env.SITE_URL}/thanks.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url:`${process.env.SITE_URL}/#menu`
    });
    res.json({url:session.url});
  } catch (e) {
    console.error("checkout error", e);
    res.status(500).json({error:"決済ページの作成に失敗しました"});
  }
});

// Stripe requires the raw request body for signature verification.
app.post("/api/stripe-webhook", express.raw({type:"application/json"}), async (req,res) => {
  let event;
  try {
    if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return res.sendStatus(503);
    event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error("webhook signature error", err.message);
    return res.sendStatus(400);
  }
  if (event.type !== "checkout.session.completed") return res.json({received:true});
  try {
    await ensureDb();
    const inserted = await pool.query(
      "INSERT INTO processed_stripe_events(event_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING event_id",
      [event.id]
    );
    if (inserted.rowCount === 0) return res.json({received:true, duplicate:true});
    const session = event.data.object;
    if (session.payment_status !== "paid") return res.json({received:true, unpaid:true});
    const product = session.metadata?.product;
    const item = PRODUCTS[product];
    const email = session.customer_details?.email || session.customer_email;
    if (!item || !email) throw new Error("Missing product or customer email in paid checkout");
    const reader = session.metadata?.reader || "月詠（つくよみ）";
    const question = session.metadata?.question || "特になし";
    const reading = await createReading({product,reader,question,format:item.length});
    const html = `<div style="font-family:sans-serif;line-height:1.9;max-width:680px;margin:auto;color:#252333"><h1>占彩堂｜鑑定結果</h1><p>${escapeHtml(reader)}より、心を込めてお届けします。</p><div style="white-space:pre-wrap">${escapeHtml(reading)}</div><hr><p style="font-size:12px;color:#666">本鑑定はAIによる娯楽・自己理解のための情報提供です。未来や結果を保証するものではありません。医療・法律・投資等の専門的助言に代わるものではありません。</p></div>`;
    const sent = await resend.emails.send({
      from:process.env.MAIL_FROM,
      to:email,
      subject:`【占彩堂】${product}の鑑定結果`,
      html,
      text:reading
    });
    if (sent.error) throw new Error(sent.error.message);
    res.json({received:true});
  } catch (err) {
    console.error("fulfillment error", err);
    // Stripe retries non-2xx responses. The event is already recorded, so delete it to allow retry.
    if (event?.id && pool) await pool.query("DELETE FROM processed_stripe_events WHERE event_id=$1",[event.id]).catch(()=>{});
    res.sendStatus(500);
  }
});

async function createReading({product,reader,question,format}) {
  if (!openai) throw new Error("OPENAI_API_KEY is not configured");
  const persona = {
    "月詠（つくよみ）":"総合運・人生の流れを静かで落ち着いた言葉で読み解く案内役",
    "愛莉（あいり）":"恋愛・復縁・相性の悩みに共感的に寄り添う案内役",
    "玄真（げんしん）":"仕事・転職・金運を現実的・分析的に整理する案内役"
  }[reader] || "総合的な相談に寄り添う案内役";
  const prompt = `あなたは「占彩堂」のAI占い師です。占い師の人格は「${reader}」。役割は「${persona}」です。
商品: ${product}
相談内容: ${question}
分量・構成: ${format}
日本語で、温かく具体的で読みやすい鑑定文を書いてください。断定的に未来を予言せず、「可能性」「ヒント」として表現してください。
相談者を不安にさせて追加購入を迫らないこと。病気・妊娠・寿命・自傷他害・犯罪・裁判・投資利益などを断定しないこと。
医療・法律・投資判断は専門家に相談するよう促し、占いだけで重要な判断をしないよう伝えてください。
末尾に「この鑑定はAIによる娯楽・自己理解のための内容であり、結果を保証しません」と明記してください。`;
  const response = await openai.responses.create({
    model:process.env.OPENAI_MODEL || "gpt-6.3-astra",
    input:prompt,
    max_output_tokens:1200
  });
  return response.output_text || "鑑定文を生成できませんでした。お問い合わせください。";
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

app.get("/thanks.html", (_req,res) => res.sendFile(path.join(__dirname,"public","thanks.html")));
app.get("/{*splat}", (_req,res) => res.sendFile(path.join(__dirname,"public","index.html")));

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`占彩堂 server listening on ${port}`));
