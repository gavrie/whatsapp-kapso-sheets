# Prompts for agents that read the WhatsApp message log

<div dir="rtl" lang="he" markdown="1">

## בקצרה: איך זה עובד

**מה נרשם.** כל הודעת וואטסאפ שלקוח שולח למספר העסקי שלכם, וכל תשובה
שאתם שולחים לו מאפליקציית WhatsApp Business בטלפון, נרשמת אוטומטית כשורה
חדשה בלשונית "Messages" בגיליון ה-Google שלכם. הודעות קוליות מתומללות
לטקסט, ותמונות ומיקומים מקבלים תיאור קצר. התמלול יכול לטעות לפעמים.

**מה לא נרשם.** הודעות מחברים ומבני משפחה שמופיעים ברשימת "Don't log"
לא נרשמות בגיליון, ונמחקות גם ממערכת ההודעות (Kapso) תוך שניות. בטלפון
שלכם הן נשארות כרגיל. גם אישורי מסירה וקריאה לא נרשמים, וגם לא הודעות
מאנשים שמסתירים את המספר שלהם מאחורי שם משתמש.

**הרשימה "Don't log".** גיליון נפרד שרק אתם עורכים. כותבים מספר טלפון
בעמודה A, בכל צורה (למשל 050-123-4567 או ‎+972 50 123 4567), ואפשר
להוסיף שם בעמודה B. כדאי לעצב את עמודה A כטקסט פשוט (עיצוב → מספר →
טקסט פשוט), כדי שה-0 בתחילת המספר לא ייעלם; המערכת מזהה את המספר נכון
גם בלי זה. שינוי ברשימה נכנס לתוקף תוך דקה. הודעות שנרשמו לפני
שהוספתם מספר נשארות בגיליון, ואפשר למחוק אותן ידנית.

**הגיליון שלכם.** הוא משותף רק איתכם (ועם הסוכן שלכם, אם תיתנו לו גישה).
את הלשוניות "Status" ו-"Control" לא עורכים, חוץ מתיבת העצירה (ראו את
[ההסבר הקצר](README.he.md)). עדיף לא לערוך את הלשונית "Messages", ולבקש מהסוכן לכתוב תוצאות ללשוניות
אחרות. לפעמים אותה הודעה מופיעה פעמיים; ה-Message ID שלה זהה, והסוכן
יודע לספור אותה פעם אחת.

**איך משתמשים בפרומפטים.** מדביקים קודם את "Context prompt" עם השם,
המקצוע והקישור לגיליון שלכם, ואחריו את המשימה שרוצים. לכל פרומפט יש
גרסה בעברית שאומרת בדיוק אותו דבר, כדי שתוכלו להבין ולשנות אותו לפי
הצורך: טווח ימים אחר, עמודות אחרות, או שאלה חדשה לגמרי.

</div>

These prompts are for Gemini in Google Sheets, or any other AI agent that can
read Google Sheets, working on one person's message log (for example Alice's or
Bob's). Start every session with the context prompt, then add the task
prompt you need.

The log's layout follows the design in
[superpowers/specs/2026-12-17-sheet-logging-design.md](superpowers/specs/2026-12-17-sheet-logging-design.md).
If the columns change, update this file too.

## How the log works

- A Cloudflare Worker adds one row to the `Messages` tab for every WhatsApp
  message a customer sends, and for every reply the owner sends from the
  WhatsApp Business app on their phone.
- Rows are only ever appended. The Worker never edits or deletes a row and
  never touches other tabs.
- Messages to and from friends and family are never in the log. The owner
  keeps a separate "Don't log" spreadsheet, and the Worker skips those numbers.
  An agent never needs that spreadsheet and shouldn't have access to it.
- Delivery and read receipts aren't logged.
- The same message can occasionally appear twice. Message ID is unique, so
  count each Message ID once.
- Senders who hide their phone number behind a WhatsApp username aren't
  logged yet.

## The `Messages` tab

| Column | Name | What it holds |
|---|---|---|
| A | Sent at | When the message was sent, in the spreadsheet's time zone (Asia/Jerusalem) |
| B | Direction | `in` from the customer, `out` from the owner |
| C | Customer phone | The customer's number, `+` and digits. The same in both directions |
| D | Customer name | The customer's WhatsApp profile name. Not always their real name |
| E | Type | `text`, `audio`, `image`, `video`, `document`, `location`, `reaction`, … |
| F | Text | The message text. For voice notes: the automatic transcript. For photos and files: the caption plus a short description. For locations: the place name and address |
| G | Media link | Link to the photo, voice note or file, if any. May need a Kapso login to open |
| H | Message ID | WhatsApp's ID for the message. Unique |
| I | Reply to | The Message ID this message quotes, if it's a reply to a specific message |
| J | Conversation ID | Kapso's conversation ID. A customer can have several over time, so group by Customer phone, not by this |
| K | Origin | `business_app` for replies from the owner's phone; `cloud_api` for automated sends |
| L | Raw | The full event as JSON, cut at 50,000 characters. Only needed for details the other columns lack |

Most messages are in Hebrew, often mixed with English, numbers and addresses.
Voice-note transcripts can contain recognition mistakes.

## Context prompt (paste first)

Every prompt below comes in English and in Hebrew. Both versions say the
same thing, so use whichever is easier to read and adjust; Gemini
understands both. Tab and column names stay in English in both versions,
because that's how they appear in the sheet.

**English**

```text
You are helping [NAME], who works as [TRADE, e.g. an electrician] in Israel,
plan their work from their WhatsApp messages with customers. They are in the
Google Sheet [LINK], tab "Messages". One row per message, oldest first.
Columns:

A Sent at (Asia/Jerusalem time), B Direction ("in" = from the customer,
"out" = from [NAME]), C Customer phone (the customer in both directions),
D Customer name (WhatsApp profile name), E Type, F Text (voice notes are
transcribed here; photos and locations are described here), G Media link,
H Message ID (unique), I Reply to (Message ID being quoted), J Conversation ID,
K Origin, L Raw (full JSON, ignore unless asked).

Rules:
- Treat each Message ID as one message; ignore repeated rows with the same ID.
- Group messages by Customer phone to follow a customer over time.
- Read relative dates ("tomorrow", "next Tuesday", "ביום שלישי הבא") relative
  to that message's Sent at, not to today. The Israeli work week starts on
  Sunday.
- Messages are mostly in Hebrew. Voice-note transcripts may contain errors;
  say when you're unsure what was meant.
- Never edit or delete anything in the "Messages" or "Status" tabs. Write your results to
  a separate tab when asked.
- Answer in [Hebrew/English].
```

**עברית**

```text
המטרה: לעזור ל[שם], שעובד/ת כ[מקצוע, למשל חשמלאי] בישראל, לתכנן את העבודה
לפי הודעות הוואטסאפ עם הלקוחות. ההודעות נמצאות בגיליון Google [קישור],
בלשונית "Messages". כל שורה היא הודעה אחת, מהישנה לחדשה. העמודות:

A Sent at – שעת השליחה (שעון ישראל), B Direction – "in" = מהלקוח,
"out" = מ[שם], C Customer phone – הטלפון של הלקוח (בשני הכיוונים),
D Customer name – השם בפרופיל הוואטסאפ, E Type – סוג ההודעה,
F Text – הטקסט (הודעות קוליות מתומללות כאן; תמונות ומיקומים מתוארים כאן),
G Media link – קישור לקובץ, H Message ID – מזהה ייחודי של ההודעה,
I Reply to – מזהה ההודעה שמצוטטת, J Conversation ID – מזהה השיחה,
K Origin – מקור ההודעה, L Raw – כל הנתונים ב-JSON (להתעלם, אלא אם מתבקש).

כללים:
- כל Message ID הוא הודעה אחת; שורות חוזרות עם אותו מזהה נספרות פעם אחת.
- לקבץ הודעות לפי Customer phone כדי לעקוב אחרי כל לקוח לאורך זמן.
- תאריכים יחסיים ("מחר", "ביום שלישי הבא", "next Tuesday") מחשבים ביחס
  ל-Sent at של אותה הודעה, לא ביחס להיום. שבוע העבודה בישראל מתחיל ביום ראשון.
- רוב ההודעות בעברית. בתמלול של הודעות קוליות יכולות להיות טעויות; לציין
  כשלא ברור מה התכוונו.
- אסור לערוך או למחוק שום דבר בלשוניות "Messages" ו-"Status". כשמתבקש, לכתוב את
  התוצאות ללשונית נפרדת.
- לענות ב[עברית/אנגלית].
```

## Task prompts

### Active customers this week

**English**

```text
Look at messages from the last 14 days. List every customer who wrote in
that period: name, phone, date of their last message, what they want in one
line, and whether the last message in the conversation is from them (they're
waiting for [NAME]) or from [NAME] (waiting for them). Sort with customers
waiting for [NAME] first, oldest wait first.
```

**עברית**

```text
לעבור על ההודעות מ-14 הימים האחרונים. לפרט כל לקוח שכתב בתקופה הזו: שם,
טלפון, תאריך ההודעה האחרונה שלו, מה הוא רוצה בשורה אחת, והאם ההודעה
האחרונה בשיחה היא ממנו (כלומר הוא מחכה ל[שם]) או מ[שם] (כלומר מחכים לו).
למיין כך שלקוחות שמחכים ל[שם] יופיעו ראשונים, החל ממי שמחכה הכי הרבה זמן.
```

### Who is waiting for a reply

**English**

```text
Find customers whose most recent message is "in" and has no "out" message
after it. For each: name, phone, how long they've been waiting, and a short
summary of what they asked. Leave out conversations that ended with only a
thank-you or an emoji.
```

**עברית**

```text
למצוא לקוחות שההודעה האחרונה שלהם היא "in" ואין אחריה הודעת "out". לכל
אחד: שם, טלפון, כמה זמן הוא מחכה, וסיכום קצר של מה שביקש. להשמיט שיחות
שהסתיימו רק בתודה או באימוג'י.
```

### Likelihood of following up

**English**

```text
For each customer active in the last 30 days, estimate how likely they are to
go ahead with the job: high, medium or low. Base it on what they wrote
(urgency, a concrete problem, asking for a price or a time, agreeing to a
quote) and on how quickly and how often they reply. Give one line of reasons
for each. Put the result in a tab called "Customer status" with the columns:
Customer phone, Customer name, Last message at, Waiting on (customer or
[NAME]), Likelihood, Reasons, Updated at. Replace the tab's contents each
time; don't touch any other tab.
```

**עברית**

```text
לכל לקוח שהיה פעיל ב-30 הימים האחרונים, להעריך מה הסיכוי שיתקדם עם
העבודה: גבוה, בינוני או נמוך. להתבסס על מה שכתב (דחיפות, בעיה מוגדרת,
בקשת מחיר או מועד, הסכמה להצעת מחיר) ועל כמה מהר וכמה פעמים הוא עונה.
לתת שורה אחת של נימוקים לכל לקוח. לכתוב את התוצאה ללשונית בשם
"Customer status" עם העמודות: Customer phone, Customer name,
Last message at, Waiting on (customer או [שם]), Likelihood, Reasons,
Updated at. בכל פעם להחליף את התוכן של הלשונית; לא לגעת בשום לשונית אחרת.
```

### Appointments and times mentioned

**English**

```text
Find every date, time or time window that a customer proposed, asked for or
agreed to in the last 30 days, and every address or location they gave.
For each: customer name and phone, the date and time as an exact date (worked
out from the message's Sent at), whether it's agreed by both sides or only
proposed, the address if known, what the job is, and the Message ID it comes
from. Mark anything ambiguous. Don't create calendar events; list them for
[NAME] to confirm.
```

**עברית**

```text
למצוא כל תאריך, שעה או טווח שעות שלקוח הציע, ביקש או הסכים אליו ב-30
הימים האחרונים, וכל כתובת או מיקום שמסר. לכל אחד: שם וטלפון של הלקוח,
התאריך והשעה כתאריך מדויק (מחושב לפי ה-Sent at של ההודעה), האם זה מוסכם
על שני הצדדים או רק הוצע, הכתובת אם ידועה, מה העבודה, וה-Message ID של
ההודעה שממנה זה נלקח. לסמן כל דבר שאינו חד-משמעי. לא ליצור אירועים ביומן;
רק לרשום אותם כדי ש[שם] יאשר/תאשר.
```

### Calendar updates (for an agent with calendar access)

**English**

```text
Using the appointment list, propose calendar changes for [NAME]'s calendar:
new events for agreed appointments, and changes where a customer moved or
cancelled one. Each event: title "<customer name> – <job>", the agreed time,
one hour unless the messages say otherwise, the address as the location, and
the customer's phone and the Message ID in the description. Show me the list
of changes and wait for my confirmation before changing the calendar. Never
delete an event that you didn't create.
```

**עברית**

```text
על סמך רשימת הפגישות, להציע שינויים ביומן של [שם]: אירועים חדשים לפגישות
שסוכמו, ועדכונים כשלקוח הזיז או ביטל פגישה. כל אירוע: כותרת
"<שם הלקוח> – <העבודה>", השעה שסוכמה, משך של שעה אחת אלא אם ההודעות
אומרות אחרת, הכתובת בשדה המיקום, והטלפון של הלקוח וה-Message ID בתיאור.
להציג לי את רשימת השינויים ולחכות לאישור שלי לפני שמשנים את היומן. אסור
למחוק אירוע שלא נוצר על ידך.
```

### What the work is

**English**

```text
For each customer active in the last 30 days, summarise the work they need:
the problem, the location (home, business, which room), anything urgent or
dangerous (for an electrician: sparks, burning smell, no power), and any
photos or voice notes that explain it (with their Media link). Group by
customer.
```

**עברית**

```text
לכל לקוח שהיה פעיל ב-30 הימים האחרונים, לסכם את העבודה שהוא צריך: הבעיה,
המיקום (בית, עסק, איזה חדר), כל דבר דחוף או מסוכן (לחשמלאי: ניצוצות, ריח
שרוף, הפסקת חשמל), וכל תמונה או הודעה קולית שמסבירה אותה (עם ה-Media link
שלה). לקבץ לפי לקוח.
```

## Working efficiently

- Read only the rows you need: filter on Sent at (for example the last 14 or
  30 days) rather than reading the whole tab. The log only grows.
- Skip column L (Raw) unless a question needs it. It is by far the largest.
- For repeated analysis, keep a small "Agent notes" tab with the Sent at of
  the last row you processed, and start from there next time.
- Use Reply to (column I) to see which message an answer refers to, for
  example which proposed time a customer said yes to.
- Don't copy message text out to other tools or documents unless the owner
  asks. The log holds customers' personal details.
