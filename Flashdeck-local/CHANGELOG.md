# Flashdeck changelog

Whole numbers are new features; tenths are small changes.

- 12.0: Saved cards, progress, settings, presentations and card pictures now live in a Supabase database, so they stay through app updates; anything saved by older versions is copied over automatically.
- 11.0: Presentations over 4 MB now save and load in parts, so big PDFs stay after a reload; "Not saved" warning in the Library if a save fails; opening a study pack no longer risks deleting a presentation with the same name.
- 10.4: Second AI prompt for example exams (multiple choice, true or false, fill in the blank, written response and more; answers flagged "(check)" when the AI solved them; figure pages go in the image column); both prompts side by side on the front page and in a new Library section.
- 10.3: Fixed a blank screen after loading cards (front page box was left unclosed in 10.2); sample deck pictures now show after removing and reloading the sample deck; loading the sample deck brings back sample cards removed earlier and still works if pictures are slow.
- 10.2: Front page has copyable instructions for making a Flashdeck CSV with an AI chat; Copy AI instructions button in the Library too.
- 10.1: Four sample cards now have pictures (planet, flag, shape, colour mix).
- 10.0: Pictures on cards (shown with the question, picture left and text right); add a picture by file, drag or paste (PNG, JPG, or first page of a PDF); Edit cards in each Library deck (edit text, picture, topic, slides; delete with Undo); import a .zip with a CSV and a PDF where the CSV's image column is the PDF page (0 = none); exports and study packs include pictures; enlarge button for pictures.
- 9.3: Sample deck replaced with 10 general trivia cards in "Test Class".
- 9.2: Version number shown at the bottom of every page.
- 9.1: Empty "Added in Flashdeck" box replaced with a New deck button.
- 9.0: Rename decks, presentations and classes; remove classes; scrolling lists (about 3 visible); names shown without .pdf/.csv with full name on hover; study pack moved to bottom; progress bar line removed.
- 8.0: Add card form in each Library deck box; tighter study screen so controls fit without scrolling.
- 7.1: Library is its own page instead of sitting above the study screen.
- 7.0: Remove card button on the study screen, with Undo, remembered removals and Restore all.
- 6.0: Classes for presentations, class shown in Library; fixed class dropdowns.
- 5.2: Export only real deck cards (Export deck as CSV; blank template); study packs skip removed cards' progress.
- 5.1: Cache-busting so updates show up right away.
- 5.0: Study this presentation button (one round of its missed cards).
- 4.0: Filter by class, topic and presentation; sort options; CSV imports merge instead of replacing.
- 3.1: Fonts and PDF reader bundled locally; single font; file picker buttons.
- 3.0: Study progress across sessions; Missed before and Not studied yet modes; most-missed list.
- 2.1: CSV example kept on one line.
- 2.0: Deck and presentations saved automatically; study pack backup file.
- 1.2: Preview storage fix for the hosted preview.
- 1.1: Card line polish, phone slide-reader scrolling, site icon.
- 1.0: Flip cards, CSV import, PDF slide import, slides open to the answer page when you miss a card.
