import wppconnect from "@wppconnect-team/wppconnect";
import axios from "axios";
import dotenv from "dotenv";
import fs from "fs";

dotenv.config();

// ====== CONFIG ======
const OPENAI_KEY = process.env.OPENAI_API_KEY;
const WEATHER_KEY = process.env.OPENWEATHER_API_KEY;
const BOT_NAME = (process.env.BOT_NAME || "джарвис").toLowerCase();

const MEMBERS_FILE = "members.json";
const chatHistory = {};
let groupMembers = {};

// ====== LOAD/SAVE MEMBERS ======
function loadMembersFile() {
  try {
    if (fs.existsSync(MEMBERS_FILE)) {
      groupMembers = JSON.parse(fs.readFileSync(MEMBERS_FILE, "utf8"));
      console.log("📁 Загружены сохранённые участники");
    }
  } catch (e) {
    console.log("⚠ Не удалось загрузить members.json", e);
  }
}

function saveMembersFile() {
  try {
    fs.writeFileSync(MEMBERS_FILE, JSON.stringify(groupMembers, null, 2));
    console.log("✅ members.json обновлён");
  } catch (e) {
    console.log("⚠ Ошибка записи members.json", e);
  }
}

loadMembersFile();

// ====== LOAD GROUP MEMBERS ======
async function loadGroupMembers(client, chatId) {
  try {
    const members = await client.getGroupMembers(chatId);
    groupMembers[chatId] = {};

    members.forEach((m) => {
      const userId = m?.id?.user
        ? `${m.id.user}@${m.id.server || "c.us"}`
        : m.id || "";

      const name =
        m?.shortName ||
        m?.name ||
        m?.pushname ||
        userId.split("@")[0] ||
        "друг";

      groupMembers[chatId][userId] = name;
    });

    saveMembersFile();
    console.log("✅ Участники чата сохранены:", groupMembers[chatId]);
  } catch (e) {
    console.log("⚠ Ошибка получения участников:", e);
  }
}

function getUserName(chatId, userId) {
  return (
    groupMembers[chatId]?.[userId] ||
    userId?.split("@")[0] ||
    "друг"
  );
}

// ====== GPT ======
async function askGPT(chatId, text) {
  try {
    if (!chatHistory[chatId]) chatHistory[chatId] = [];
    chatHistory[chatId].push({ role: "user", content: text });

    const resp = await axios.post(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-5",
        messages: chatHistory[chatId]
      },
      {
        headers: { Authorization: `Bearer ${OPENAI_KEY}` }
      }
    );

    const answer = resp.data?.choices?.[0]?.message?.content ?? "🤔";
    chatHistory[chatId].push({ role: "assistant", content: answer });
    return answer;
  } catch (e) {
    console.log("GPT ERR", e.response?.data || e);
    return "Ошибка 🤖";
  }
}

// ====== WEATHER ======
async function askWeather(text) {
  try {
    let city = null;
    let m1 = text.match(/погод[аы]\s*(в|на)?\s*([a-zа-яё\s-]+)/i);
    if (m1 && m1[2]) city = m1[2].trim();

    let m2 = text.match(/город[е]?\s+([a-zа-яё\s-]+)/i);
    if (!city && m2 && m2[1]) city = m2[1].trim();

    if (!city) {
      const words = text.replace("погода", "").trim().split(" ");
      if (words.length <= 2 && words[0].length > 2) {
        city = words.join(" ").trim();
      }
    }

    if (!city) return "Уточни город 😊 (пример: погода Астана)";

    const normalizeMap = {
      "астана": "Astana",
      "нур-султан": "Astana",
      "нурсултан": "Astana",
      "алматы": "Almaty",
      "павлодар": "Pavlodar",
      "семей": "Semey",
    };

    const lower = city.toLowerCase();
    if (normalizeMap[lower]) city = normalizeMap[lower];

    const resp = await axios.get(
      `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(
        city
      )}&appid=${WEATHER_KEY}&units=metric&lang=ru`
    );

    const w = resp.data;

    return `Погода в *${w.name}*:
🌡 ${Math.round(w.main.temp)}°C
☁ ${w.weather[0].description}`;
  } catch (e) {
    console.log("Weather ERR:", e.response?.data || e);
    return "Не могу узнать погоду, возможно мой создатель не добавил этот город 😊";
  }
}

// ====== AUTO-WELCOME ======
async function ensureWelcome(client, chatId) {
  if (!groupMembers[chatId]) {
    console.log("🎉 Новая группа найдена:", chatId);
    await loadGroupMembers(client, chatId);

    await new Promise(r => setTimeout(r, 3000));

    const welcome = `Вечер в хату Уважаемые!

Чтобы обратиться ко мне — просто напишите *${BOT_NAME}*.
Я могу отвечать на вопросы, помогать, подсказывать и показывать погоду 😉`;

    await client.sendText(chatId, welcome);
    console.log("✅ Автоприветствие отправлено");
  }
}

// ====== MAIN ======
wppconnect
  .create({
    session: "gpt-bot",
    headless: true,
    logQR: true,
    browserArgs: ["--no-sandbox"],
    folderNameToken: "./tokens"
  })
  .then((client) => {
    console.log("✅ Бот запущен (HEADLESS)");

    client.onMessage(async (msg) => {
      if (!msg.body) return;

      const text = msg.body.trim().toLowerCase();
      const chatId = msg.from;

      await ensureWelcome(client, chatId);

      if (!text.includes(BOT_NAME)) return;

      console.log("📩 Получено:", msg.body);

      if (msg.isGroupMsg && !groupMembers[chatId]) {
        await loadGroupMembers(client, chatId);
      }

      let typing = true;
      const typingInterval = setInterval(() => {
        if (typing) client.startTyping(chatId);
      }, 3000);

      const senderId =
        msg?.sender?.id?.user
          ? `${msg.sender.id.user}@${msg.sender.id.server || "c.us"}`
          : msg.sender?.id || msg.from;

      const userName = getUserName(chatId, senderId);
      const cleaned = text.replace(BOT_NAME, "").trim();

      let answer = "";
      try {
        if (cleaned.includes("погод") || cleaned.includes("город")) {
          answer = await askWeather(cleaned);
        } else {
          answer = await askGPT(chatId, cleaned);
        }
      } catch (e) {
        answer = "Ошибка 🤖";
      }

      const reply = `${userName}, ${answer}`;

      await client.reply(chatId, reply, msg.id);
      console.log("✅ Ответ:", reply);

      typing = false;
      clearInterval(typingInterval);
      await client.stopTyping(chatId);
    });
  })
  .catch((err) => console.log("❌ Ошибка:", err));