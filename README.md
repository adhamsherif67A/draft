# Draft

Two tools on one shelf. A lecture becomes a book; a drawing becomes a part.
Engineering day, Monday 28 December 2026.

## Start it

Windows: double-click **start.bat**. It opens http://localhost:8080 in your browser.

If it says Python was not found, install it once (free, from the Microsoft Store, search "Python 3"), then double-click start.bat again. Nothing else needs installing. No account, no key, no internet.

Mac or Linux: `./start.command` (or `python3 server.py`).

Keep the little console window open while you use the app. Closing it stops the app.

## The lecture tool

1. Home → click the book → name the lecture, course, code, date, speech language.
2. **Start recording.** Speak. Lines appear as you speak; the last line is bright.
3. **Stop.** The book closes on the cover with the name, course and date.
4. Click the cover. Left page is the explanation, right page the problems, and **Ask** answers questions using only what was said in that lecture, with the minute it was said.

Recording controls, bottom of the black screen:
- **AR / EN** — switch the recognizer's language mid-lecture.
- **Local / Google** — which recognizer is listening (see below).
- **Pause**, **Stop**.

## The drawing tool

1. Home → click the sheet.
2. Photograph or upload the drawing (**Photo**), or just type the numbers.
3. Type the dimensions in plain words, for example:
   `length 120, height 80, depth 24, two holes 12`
   Also accepted: `120x80x24`, `12 cm x 8 cm x 2.4 cm`, `L 120 W 80 T 24`, `2 x Ø12`, `2 x 12 holes`, Arabic (`طول 120 عرض 80 سمك 24`).
   **Typed numbers always win** over anything read from the photo.
4. Units: mm, cm or inch. Everything is converted to millimetres.
5. **Download model** gives a binary STL in millimetres, which opens in SolidWorks, Fusion, or any slicer.

### The edge of it

The model is one flat profile pushed to a thickness:
- plates, rectangular profiles
- L brackets
- round holes through the part

Not modelled: sections, tolerances, fillets, chamfers, revolves, threads, countersinks, stepped or non-uniform thickness. If it is not a flat profile with holes, this tool is the wrong tool.

## What needs the internet

Nothing, by default. The speech model and the OCR engine are in this folder.

Two things use the internet if you choose them:
1. **Google** recognizer (the button on the recording screen). Chrome's own speech service: better on Egyptian Arabic, needs internet. If it fails, the app switches to Local by itself and keeps recording.
2. Nothing else. The drawing tool, the STL export, the book, and Ask all work offline.

## Which recognizer to use

- **Local** (default): Whisper, running in this folder. Works offline. Good on English, decent on Egyptian Arabic. Its weakness: English technical words inside an Arabic sentence come out written in Arabic letters.
- **Google**: needs internet. Strongest on Arabic, including English terms inside an Arabic sentence.

Try both on your own voice before Monday and keep the one that reads better for you.
