// Instructions the user can paste into an AI chat to make a Flashdeck CSV.
const CSV_BASICS = `- The first line must be exactly this header:
question,answer,presentation,page,topic,class,image
- After that, one card per line.
- If a field has a comma, quote mark or line break, wrap the whole field in double quotes and double any quote marks inside it.
- Plain text only: no Markdown, bullets or numbering. Write math in plain text, for example sigma = P / A, x^2, sqrt(3).
- Don't write anything before or after the CSV.`;

export const AI_PROMPTS = {
  slides: `You are helping me make flashcards for a study app called Flashdeck. I will give you my lecture slides, notes, or a topic. Turn them into flashcards and give me the result as a CSV file. If you can't make files, put the CSV in one code block.

What goes in each column:
- question: a clear, specific question that tests one idea.
- answer: short and correct, ideally under 25 words. Only use facts from my material.
- presentation: the exact file name of the PDF the card comes from, for example lecture5.pdf. Leave blank if it isn't from a PDF.
- page: the PDF page number where the answer is found (count pages in the PDF, not the printed slide number). Leave blank if you aren't sure; the app can search the slides itself.
- topic: a short topic name, for example Phase diagrams. Spell each topic the same way every time.
- class: my course code, for example CIV E 270. Use the same one for every card unless I say otherwise.
- image: put 0 unless I ask for picture cards (see below).

CSV rules:
${CSV_BASICS}

Picture cards (only if I ask): the image column is a page number in a PDF that I will put in a .zip together with the CSV. That page is shown next to the question. Use 0 for no picture. If the picture is on one of my slides, use that slide's PDF page number, and I'll zip the CSV with that PDF.

Make about [number of cards] cards covering the key definitions, equations and concepts. My class is [course code].`,

  exam: `You are helping me make flashcards for a study app called Flashdeck from example or practice exams. I will attach the exam file(s), and the answer key or solutions if I have them. Turn the exam questions into flashcards and give me the result as a CSV file. If you can't make files, put the CSV in one code block.

Turning questions into cards:
- Make one card for every question. If a question has parts (a, b, c...), make one card per part, and repeat any information from the main question that the part needs.
- Keep the question's wording, and include every given value, unit and condition needed to answer it, so each card makes sense on its own.
- Multiple choice: put the question and all of its options on the front, on one line, like: What is the SI unit of stress? A) N B) Pa C) J D) W. The answer starts with the correct letter and option text, like: B) Pa. If "none of the above" or "all of the above" is correct, use that.
- True or false: start the question with "True or false:". The answer starts with True or False.
- Fill in the blank: write the blank as ____. The answer is the missing word or words.
- Matching: make one card per item, and list all the choices in the question.
- Short answer, written response, calculations and derivations: keep the full question.
- Sketch or drawing questions: describe in the answer what the correct sketch shows.
- Any other question type: use the same idea, the question on the front and the answer on the back.
- If the same question appears on more than one exam with the same answer, make only one card. If the answers differ, make one card per exam and name the exam in the question, like: (2023 final).

The answer side:
- If the answer key only gives the answer, write just that answer.
- If the answer key shows an explanation or working, or there is no answer key and an explanation helps, write the answer first, then a brief but clear explanation. For calculations, show the steps: the equation, the numbers substituted, and the result with units. Example: C) 45 MPa. sigma = P / A = 9000 N / 200 mm^2 = 45 MPa
- If there is no answer key for a question and you worked out the answer yourself, add (check) at the very end of the answer so I know to verify it.
- Keep answers as short as they can be while still being understandable.

Questions with a figure, diagram, graph, photo or table:
- Put the exam PDF page number where that figure is in the image column. I will zip the CSV with the exam PDF so that page shows next to the question. If I give you more than one exam PDF, write the file name and page like: final-2023.pdf#4
- Still write the question so it reads well next to the picture. Don't write "see page X".
- Use 0 in the image column for questions with no figure.

What goes in each column:
- question and answer: as described above.
- presentation and page: leave both blank. The exam isn't my lecture slides, and Flashdeck will search my slides for the page that covers each question.
- topic: a short topic name for the question, for example Torsion. Spell each topic the same way every time.
- class: my course code. Use the same one for every card.
- image: the figure page as described above, or 0.

CSV rules:
${CSV_BASICS}

My class is [course code].`,
};
