# Rida

**Drop in a PDF, a scan or a photo of a page. Rida turns it into clean text beside the original, and reads it to you in a voice you choose.** You can also write or paste your own text and listen to that.

Free, runs on your own computer, no account needed.

![A page of Alice in Wonderland next to its text. The sentence being read is lit up in both.](docs/reader.webp)

## Start it

You need [Node.js](https://nodejs.org) 22.18 or newer. The version offered on its front page is fine.

**1. Get Rida.** [Download it as a ZIP](https://github.com/ausdavoud/rida/archive/refs/heads/main.zip) and unpack it, or use git:

```bash
git clone https://github.com/ausdavoud/rida.git
```

**2. Open a terminal in that folder** and install what it needs. You do this only once.

```bash
npm install
```

**3. Start it.**

```bash
npm start
```

Now open **http://localhost:4321**. Leave the terminal window open while you use Rida, and press `Ctrl` + `C` in it to stop.

Click *Try the first pages of Alice in Wonderland* to see how it works.

![Rida's first page, with a box to drop a document in and a button to write something](docs/home.webp)

## What works right away, and what needs a GPU

| You want to | Right away | With a free GPU from Kaggle |
|---|---|---|
| Open PDFs that have text inside them | Yes | Yes |
| Write or paste your own text | Yes | Yes |
| Read scans and photos | No | Yes |
| Listen | A few passages a day | As much as you like |

## Get a free GPU

Two models do the heavy work: PaddleOCR-VL reads pages and OmniVoice speaks. Kaggle lets you run both for free, 30 hours a week. Setting it up takes about ten minutes, most of it waiting.

1. Make a [Kaggle](https://www.kaggle.com) account and verify your phone number in its settings. Without that, Kaggle does not hand out GPUs.
2. In Rida, open **Connections** and press **Download notebook**.
3. On Kaggle, create a new notebook, choose *File → Import Notebook* and pick the file you downloaded.
4. In the panel on the right, set *Accelerator* to **GPU T4 x2** and turn *Internet* on.
5. Press **Run All**. After about five minutes, the last cell prints an address.
6. Paste that address into **Connections** in Rida and press **Connect**. It says *Worker online* when it is ready.

Three things to remember:

- **Keep the address to yourself.** Anyone who has it can use your GPU.
- **Keep the Kaggle page open** while you use Rida, and end the session when you are done, because an open one uses up your hours.
- **The address is new every time** you run the notebook, so paste it again next time.

Kaggle is for personal, non-commercial use, so give each person their own notebook.

## How to

| To | Do this |
|---|---|
| Listen | Press play, or click any sentence to start there. The space bar pauses, and the arrow keys move between passages. |
| Follow every word | Press the *ab* button at the bottom right. |
| Zoom in on a page | Use + and − above the page, or pinch on a trackpad, or hold `Ctrl` or `⌘` and scroll. Click the percentage to go back. |
| Fix a mistake | Double-click the paragraph. |
| Write your own text | Press *Write something* on the first page. It is saved as you type. *Edit* brings you back to it later. |
| Read only part of a big file | Tick chapters or pages, or type them, such as `1-20, 35`. More than 20 pages never start without asking. |
| Change the voice | Click its name at the bottom left. |
| Add your own voice | Choose *Add a voice* there and use about ten seconds of clear speech. Only copy a voice whose owner agreed. |
| Save the text or the sound | *Export* gives you Markdown or MP3, for a page, a chapter or everything. |
| See how far you are | The *Dashboard* shows what is read, voiced and listened to for every file. |

![Writing a text with headings, bold words and a list](docs/write.webp)

## If something goes wrong

| You see | What to do |
|---|---|
| *Worker offline* | The Kaggle session ended. Run the notebook again and paste the new address. |
| *This page is a picture* | The PDF is a scan. Connect a GPU as described above. |
| The voice stops after a few passages | The free demo's daily limit is used up. Connect a GPU, or wait until tomorrow. |
| *Rida is open in another tab* | Press *Use Rida here*. |
| `EADDRINUSE` in the terminal | Rida is running already, or something else uses its place. On a Mac or Linux, `PORT=4400 npm start` starts it at http://localhost:4400 instead. That address has a library of its own. |

To update, run `git pull`, `npm install` and `npm start` again. With the ZIP, download it again and copy your old `settings.json` into the new folder. Your library is in the browser, so it stays.

## Where your things are

Documents, texts, voices and recordings stay in your browser, on this computer. Clearing the browser's site data deletes them. Settings and tokens are in `settings.json` in this folder.

What leaves your computer depends on what you choose under **Connections**. Page images go to the page reader. The text being read aloud and a sample of the voice go to the voice service. At first that is OmniVoice's public demo on Hugging Face.

---

## Other places to run the models

Each one is a single function in [engines.js](engines.js).

| Job | Where | Cost | Good to know |
|---|---|---|---|
| Reading pages | Text already in the PDF | Free, instant, private | Cannot read scans or photos |
| Reading pages | Your own worker | Your GPU, or Kaggle | About 6 seconds a page on a T4, plus the upload |
| Reading pages | PaddleOCR hosted by Baidu | Free with an AI Studio token | Page images are sent to Baidu |
| Speaking | Your own worker | Your GPU, or Kaggle | 2 to 3 times faster than you listen, on a T4 |
| Speaking | OmniVoice's Hugging Face demo | Free, a few passages a day | Text and voice samples are sent there |

[worker/worker.py](worker/worker.py) is the same file everywhere. On a GPU server, run

```bash
pip install omnivoice soundfile "paddleocr[doc-parser]>=3.8,<3.9"
```

```bash
python worker.py ocr speak --tunnel
```

Leave out `ocr` or `speak` to run only one of them, and `--tunnel` if it runs on this computer. The tunnel is Gradio's free share link, which lasts a week.

Anything else that answers these calls works too:

    GET  {address}         ->  {"jobs": ["ocr", "speak"], "gpu": "any name"}
    POST {address}/ocr     page image           ->  {"width", "height", "blocks": [{"label", "text", "bbox"}]}
    POST {address}/speak   {"text", "language"?, "ref_audio" (base64 WAV or MP3), "ref_text"}  ->  MP3 or WAV

To save uploading the voice for every passage, `/speak` may answer with an `X-Voice: <id>` header. The app then sends `{"text", "language"?, "voice": "<id>"}` instead, and sends the sample again if the answer is 410.

## Working on it

`npm run dev` serves the app with live reloading, on the same port. The interface is built from [shadcn/ui](https://ui.shadcn.com) components in `src/components/ui`, the editor is [Tiptap](https://tiptap.dev), and the postman lives in `src/lib/postman.js` and only ever appears in the drop box.

`npm test`, `npm run check` and `python3 test/worker_test.py` check the app. The notebook carries a copy of `worker.py`, and a test fails if the two differ.

- **Audio files.** *Load saved audio* only takes files that Rida saved, because they carry a list of which words are at which second.
- **Single words.** The voice model does not report when it says each word, so the place inside a sentence is worked out from the sound and can be off by a word.

## Licence

Copyright © 2026 ausdavoud. Rida is free software under the [GNU Affero General Public License, version 3](LICENSE). You may use, change and share it. If you pass it on, or let others use a changed version over the internet, you have to offer them the source code under the same licence.

Not everything here falls under it:

- The components in `src/components/ui` come from [shadcn/ui](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md), copyright © shadcn, under the MIT licence.
- OmniVoice's code is Apache 2.0, but its **model weights are CC-BY-NC: non-commercial use only**.
- Nell and Otis (`public/voices`) and `test/omnivoice.wav` were made with those weights, so treat them as non-commercial too. They are synthetic voices, not recordings of people.
