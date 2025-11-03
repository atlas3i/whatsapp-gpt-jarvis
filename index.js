import wppconnect from "@wppconnect-team/wppconnect";
import axios from "axios";
import fs from "fs";
import dotenv from "dotenv";

dotenv.config();

/* ✅ CONFIG */
const OPENAI_KEY = process.env.OPENAI_API_KEY;
const WEATHER_KEY = process.env.OPENWEATHER_API_KEY;
const BOT_ALIASES = ["багладит", "багла", "багл"];
const MAIN_BOT_NAME = "Багладит";

/* ✅ FILES */
const MEMBERS_FILE = "./members.json";
const MEMORY_FILE = "./memory.json";
const BOT_HISTORY_FILE = "./bot_history.json";

/* ✅ STORES */
let groupMembers = {};
let userMemory = {};
let chatHistory = {};
let botHistory = {}; // { chatId: [ {question, answer} ] }

/* -------------------------------------------------------------------------- */
/* ✅ LOAD FILES                                                              */
/* -------------------------------------------------------------------------- */
function loadJSON(path) {
  try {
    return JSON.parse(fs.readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}
function saveJSON(path, data) {
  fs.writeFileSync(path, JSON.stringify(data, null, 2));
}

groupMembers = loadJSON(MEMBERS_FILE);
userMemory = loadJSON(MEMORY_FILE);
botHistory = loadJSON(BOT_HISTORY_FILE);

/* -------------------------------------------------------------------------- */
/* ✅ RANDOM NAME USE (50/50)                                                 */
/* -------------------------------------------------------------------------- */
function personalize(name, text) {
  const funny = [
    "Слышь, брат",
    "Эй, бро",
    "Здорово, тигр",
    "Слышь, кабанчик",
    "Алё, 102",
    "Э, щещек",
    "Салам, самурай",
    "Ну ты и кадр",
    "Живой, епт?",
    "Ну здорова, балбес",
    "Э, бродяга",
  ];

  const obscene = [
    "Здарова, епта",
    "Слышь, бля",
    "Чё за хрень",
    "Ну ты даёшь, ищак",
    "Емаё, братан",
    "Да ну нах",
    "Слышь, хули",
    "Ебать, ну ты даёшь",
    "Хули надо",
    "Ну нах",
    "Всмысле бля",
    "Ща охуеешь",
  ];

  const pool = [...funny, ...obscene];

  // 50% — обращение по имени
  if (Math.random() < 0.3) {
    return `${name}, ${text}`;
  }

  // 50% — рандомный прикол/мат
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return `${pick}, ${text}`;
}

/* -------------------------------------------------------------------------- */
/* ✅ BLOCK STATUS (Актуальное)                                               */
/* -------------------------------------------------------------------------- */
function isStatusId(id) {
  return String(id || "").includes("status@broadcast");
}

async function safeReply(client, chat, text, msgId = null) {
  if (isStatusId(chat)) {
    console.log("⛔ Блокировка: попытка отправить в Актуальное");
    return;
  }
  return client.reply(chat, text, msgId);
}

/* -------------------------------------------------------------------------- */
/* ✅ TYPING WHILE THINKING                                                   */
/* -------------------------------------------------------------------------- */
function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function typingWhile(client, chatId, promise) {
  let active = true;

  (async () => {
    while (active) {
      try {
        await client.startTyping(chatId);
      } catch {}
      await delay(1200);
    }
    try {
      await client.stopTyping(chatId);
    } catch {}
  })();

  const res = await promise;
  active = false;
  return res;
}

/* -------------------------------------------------------------------------- */
/* ✅ GROUP MEMBERS                                                           */
/* -------------------------------------------------------------------------- */
async function loadGroupMembers(client, chatId) {
  try {
    const members = await client.getGroupMembers(chatId);
    groupMembers[chatId] = {};

    members.forEach((m) => {
      const userId = m?.id?.user
        ? `${m.id.user}@${m.id.server || "c.us"}`
        : m.id;
      const name =
        m?.shortName ||
        m?.name ||
        m?.pushname ||
        userId?.split("@")[0] ||
        "брат";

      groupMembers[chatId][userId] = name;
    });

    saveJSON(MEMBERS_FILE, groupMembers);
    console.log("✅ participants saved:", groupMembers[chatId]);
  } catch (e) {
    console.log("⚠ Ошибка loadGroupMembers:", e);
  }
}

function getUserName(chatId, userId) {
  return (
    groupMembers?.[chatId]?.[userId] ||
    userId?.split("@")[0] ||
    "брат"
  );
}

/* -------------------------------------------------------------------------- */
/* ✅ MEMORY — “запомни …”                                                    */
/* -------------------------------------------------------------------------- */
function rememberUser(senderId, text) {
  const m = text.match(/^запомни\s+(.*)$/i);
  if (!m) return false;

  if (!userMemory[senderId]) userMemory[senderId] = [];
  userMemory[senderId].push(m[1].trim());
  saveJSON(MEMORY_FILE, userMemory);
  return true;
}

function getUserMemory(senderId) {
  return userMemory[senderId] || [];
}

/* -------------------------------------------------------------------------- */
/* ✅ SAVE BOT ANSWERS                                                        */
/* -------------------------------------------------------------------------- */
function saveBotAnswer(chatId, question, answer) {
  if (!botHistory[chatId]) botHistory[chatId] = [];
  botHistory[chatId].push({ question, answer });
  saveJSON(BOT_HISTORY_FILE, botHistory);
}

function searchBotHistory(chatId, text) {
  return (botHistory[chatId] || []).find((x) =>
    x.question.includes(text)
  );
}

/* -------------------------------------------------------------------------- */
/* ✅ GPT                                                                     */
/* -------------------------------------------------------------------------- */
async function askGPT(senderId, text) {
  try {
    if (!chatHistory[senderId]) chatHistory[senderId] = [];

    chatHistory[senderId].push({ role: "user", content: text });

    const memory = getUserMemory(senderId);

    const resp = await axios.post(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-5",
        messages: [
          {
            role: "system",
            content: `
    Ты — ${MAIN_BOT_NAME}, дерзкий, смешной, немного быдловатый бот.
    Общение простое, уличное. Можно материться умеренно: типа "еб*ть", "хули", "нах", 
    "бл*", "пиз*ец" — но без оскорблений личности.
    Нельзя унижать людей по нации, полу, религии и т.п.
    Можно называть "бро", "братишка", "пацан", "бандит", шутить грязно.
    Говори коротко, иногда резко, но дружелюбно.
    Иногда обращайся по имени, иногда в шутливо-дерзкой форме.  
Память: ${memory.join("; ") || "нет"}`
          },
          ...chatHistory[senderId]
        ]
      },
      { headers: { Authorization: `Bearer ${OPENAI_KEY}` } }
    );

    const answer = resp.data?.choices?.[0]?.message?.content ?? "че-то я завис 🤯";
    chatHistory[senderId].push({ role: "assistant", content: answer });

    saveBotAnswer(senderId, text, answer);
    return answer;
  } catch (e) {
    console.log("GPT ERR:", e.response?.data || e);
    return "У меня мозги вскипели 😵";
  }
}

/* -------------------------------------------------------------------------- */
/* ✅ WEATHER                                                                 */
/* -------------------------------------------------------------------------- */
async function askWeather(text) {
  try {
    text = text.toLowerCase();
    let city = null;

    let m1 = text.match(/погод[аы]\s*(в|на)?\s*([a-zа-яё\s]+)/);
    if (m1?.[2]) city = m1[2].trim();

    let m2 = text.match(/город[е]?\s+([a-zа-яё\s]+)/);
    if (!city && m2?.[1]) city = m2[1].trim();

    if (!city) return "Город скажи, брат 🫠";

    const norm = {
      "астана": "Astana",
      "астане": "Astana",
      "нур-султан": "Astana",
      "алматы": "Almaty",
      "алмате": "Almaty",
      "семей": "Semey",
      "семее": "Semey",
      "павлодар": "Pavlodar",
      "павлодаре": "Pavlodar"
    };

    const low = city.toLowerCase();
    if (norm[low]) city = norm[low];

    const r = await axios.get(
      `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(
        city
      )}&appid=${WEATHER_KEY}&units=metric&lang=ru`
    );

    const w = r.data;
    return `В *${w.name}*: ${Math.round(w.main.temp)}°C, ${w.weather[0].description}`;
  } catch {
    return "Не знаю такого города 🙄";
  }
}

/* -------------------------------------------------------------------------- */
/* ✅ MAIN                                                                    */
/* -------------------------------------------------------------------------- */
wppconnect
  .create({
    session: "bagladit",
    headless: true,
    logQRCode: true,
    folderNameToken: "./tokens",
    browserArgs: ["--no-sandbox"],
  })
  .then((client) => {
    console.log("✅ Бот запущен");

    /* -------- GREETING ON ADD -------- */
    client.onNotificationMessage(async (event) => {
      const chatId = event?.chatId;
      if (!chatId) return;

      if (event.type === "invite" || event.type === "add") {
        console.log("🎉 Меня добавили в группу:", chatId);

        await delay(2000);
        await loadGroupMembers(client, chatId);

        if (!groupMembers[chatId] || Object.keys(groupMembers[chatId]).length <= 1) {
          await safeReply(
            client,
            chatId,
            `Йо, я — ${MAIN_BOT_NAME}!  
Зови — Багла 😎`
          );
        }
      }
    });

    /* -------- PROCESS MESSAGES -------- */
    client.onMessage(async (msg) => {
      if (!msg?.body) return;

      const text = msg.body.toLowerCase();
      const triggered = BOT_ALIASES.some((x) => text.includes(x));
      if (!triggered) return;

      console.log("📩 Получено:", msg.body);

      const senderId = msg?.sender?.id?.user
        ? `${msg.sender.id.user}@${msg.sender.id.server}`
        : msg.sender?.id || msg.from;

      if (msg.isGroupMsg && !groupMembers[msg.from]) {
        await loadGroupMembers(client, msg.from);
      }

      const userName = getUserName(msg.from, senderId);

      /* ✅ memory */
      if (rememberUser(senderId, text)) {
        return safeReply(
          client,
          msg.from,
          personalize(userName, "Понял, записал брат 😉"),
          msg.id
        );
      }

      /* Clean */
      let cleaned = text;
      BOT_ALIASES.forEach((a) => (cleaned = cleaned.replace(a, "")));
      cleaned = cleaned.trim();

      /* ✅ HISTORY FIRST */
      const old = searchBotHistory(senderId, cleaned);
      if (old) {
        return safeReply(
          client,
          msg.from,
          personalize(userName, old.answer),
          msg.id
        );
      }

      /* ✅ WEATHER */
      if (cleaned.includes("погод") || cleaned.includes("город")) {
        const reply = await typingWhile(
          client,
          msg.from,
          askWeather(cleaned)
        );
        return safeReply(
          client,
          msg.from,
          personalize(userName, reply),
          msg.id
        );
      }

      /* ✅ GPT */
      const reply = await typingWhile(
        client,
        msg.from,
        askGPT(senderId, cleaned)
      );

      return safeReply(
        client,
        msg.from,
        personalize(userName, reply),
        msg.id
      );
    });
  })
  .catch((err) => console.log("❌ Ошибка:", err));
