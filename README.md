# Majburiy Obuna Telegram Bot (Force-Subscribe Group Guard)

Guruhlarda foydalanuvchilar yozishdan oldin belgilangan kanal va guruhlarga obuna bo'lishini majburiy qiluvchi, **TypeScript + grammY + SQLite** texnologiyalarida qurilgan professional Telegram bot hamda **Telegram ichidagi + Web Admin Panel**.

## Asosiy imkoniyatlar

- **Majburiy obuna nazorati**:
  - Obuna bo'lmagan foydalanuvchi guruhga xabar yozsa, xabari darhol o'chiriladi, foydalanuvchi guruhda yozishdan cheklanadi (`Mute`) va obuna bo'lishi kerak bo'lgan kanallar havolalari bilan ogohlantirish chiqariladi.
  - **✅ Tekshirish tugmasi**: Foydalanuvchi obuna bo'lgach tugmani bosishi bilan cheklov darhol yechiladi va ogohlantirish xabari o'chiriladi.
  - **⚡ Avtomatik ochish (`chat_member`)**: Foydalanuvchi majburiy kanalga obuna bo'lgan zahoti (hatto tugmani bosmasdan ham) guruhdagi cheklovi avtomatik olib tashlanadi.
  - **Bot shaxsiy chatidan tekshirish (`/start`)**: Ogohlantirish o'chib ketgan taqdirda ham foydalanuvchi botga `/start` yozib cheklovini yechishi mumkin.
  - **Adminlar daxlsizligi**: Guruh adminlari, anonim adminlar va bot adminlari tekshiruvdan ozod.
- **Telegram ichidagi Admin Panel (`/admin`)**:
  - 📢 **Majburiy kanallar/guruhlar**: `@username`, `t.me/...`, `-100...` ID yoki oddiy **Forward xabar** orqali qo'shish, yoqish/o'chirish, taklif havolasini tahrirlash, bot adminlik holatini tekshirish.
  - 👥 **Himoyalangan guruhlar**: Bot qaysi guruhga admin qilib qo'shilsa avtomatik ro'yxatga olinadi. Har bir guruh uchun himoyani yoqish/o'chirish, **Umumiy kanallar** yoki **Maxsus kanallar** rejimini tanlash.
  - ⚙️ **Sozlamalar**: Jazo rejimi (`Mute + Delete` yoki `Delete only`), ogohlantirishni avtomatik o'chirish taymeri (`Off / 30s / 60s / 120s / 300s`), yangi kirganlarni tekshirish va ogohlantirish matnini tahrirlash.
  - 👮 **Adminlar**: Yangi admin qo'shish / o'chirish.
  - 📊 **Statistika va Loglar** + 📣 **Barcha guruhlarga e'lon yuborish**.
- **Web Admin Panel (`http://127.0.0.1:3000`)**:
  - Parol bilan himoyalangan zamonaviy boshqaruv paneli.

## O'rnatish va ishga tushirish

1. Paketlarni o'rnating:
   ```bash
   npm install
   ```

2. `.env.example` dan `.env` faylini yarating va to'ldiring:
   ```bash
   copy .env.example .env
   ```
   - `BOT_TOKEN` — [@BotFather](https://t.me/BotFather) dan olingan token
   - `ADMIN_IDS` — O'zingizning Telegram User ID raqamingiz ([@userinfobot](https://t.me/userinfobot) dan yoki botga `/myid` yuborib olishingiz mumkin)
   - `WEB_ADMIN_PASSWORD` — Web admin panel paroli

3. Build qiling va ishga tushiring:
   ```bash
   npm run build
   npm start
   ```
   Yoki ishlab chiqish rejimida:
   ```bash
   npm run dev
   ```

4. Testlarni ishga tushirish:
   ```bash
   npm run build
   npm test
   ```

## Qanday ishlatiladi?

1. Botni majburiy qilmoqchi bo'lgan **kanal yoki guruhlaringizga Admin** qilib qo'shing (bot a'zolarni tekshira olishi uchun kerak).
2. Botning shaxsiy chatida `/admin` buyrug'ini bosing va **📢 Majburiy kanallar** bo'limidan o'sha kanallarni qo'shing.
3. Endi botni himoya qilmoqchi bo'lgan **istalgan guruhingizga Admin** qiling (`Xabarlarni o'chirish` va `Foydalanuvchilarni cheklash` huquqlari bilan).
4. Tayyor! Endi guruhda obuna bo'lmagan hech kim yoza olmaydi.
