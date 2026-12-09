"""Regenerates recruiting-table.pdf: a synthetic Google-Sheets-style printout (invented data).

Run: python3 tests/fixtures/make_recruiting_table.py  (needs reportlab)
Cells are drawn one by one, wrapped to the column width and vertically centered like Sheets,
so the PDF reader merges some neighboring cells into one text run, as it does with real exports.
"""
from pathlib import Path
from reportlab.lib.pagesizes import letter
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

FONT, SIZE, LEAD, PAD = "Helvetica", 5, 6, 1.5
COLS = [52, 92, 135, 174, 252, 330, 408, 486, 564]  # column starts; last is the right edge
HEADERS = [
    "Timestamp", "Your Name (optional)", "Company Name",
    "Role Applied To (Specify New Grad vs Intern, Season, and Year)",
    "What Stages of the Interview Process did you go through?",
    "Please input some details about the process that you went through",
    "Input any recruiter name and emails here (optional)",
    "Any other information that would be helpful to know?",
]
ROWS = [
    ["10/10/2024 11:45:58", "Sample Student A", "Example Robotics", "Software Engineering Intern",
     "Phone screen and final interview", "Friendly recruiter screen, then three technical rounds.", "", ""],
    ["10/10/2024 11:47:50", "Sample Student B", "Acme Insurance", "Software Development Intern",
     "1. Questionnaire\n2. OA\n3. Virtual Interview\n4. Offer",
     "OA was one medium question. Interview was 30 min technical, 30 min behavioral.",
     "Pat Recruiter (pat@example.com)", "Career fair helped a lot."],
    ["10/10/2024 11:51:34", "Sample Student B", "Chicago Example Company",
     "Software Engineer Internship - Summer 2025",
     "1. Online Assessment\n2. Video Interview (Technical)",
     "Three questions in 2.5 hours.", "Sam Hiring - sam@example.com", ""],
    ["10/10/2024 11:52:06", "", "Example Social", "Summer 2024 SWE Intern",
     "OA, recruiter phone screen, virtual onsite", "Generic questions; research the product.", "", ""],
    ["10/15/2024 19:57:34", "Sample Student C", "Example Foods", "Operations Intern",
     "Phone screen\nOnsite", "Behavioral only.", "", "Apply early. Recruiting starts in August."],
    ["10/16/2024 09:12:00", "Sample Student D", "Example Bank", "Summer 2025 Analyst Intern",
     "Superday", "Two case questions.", "Riley Recruiter <riley@example.com>", ""],
]


def wrap(text, width):
    lines = []
    for para in text.split("\n"):
        line = ""
        for word in para.split():
            trial = f"{line} {word}".strip()
            if line and stringWidth(trial, FONT, SIZE) > width:
                lines.append(line)
                line = word
            else:
                line = trial
        lines.append(line)
    return lines


def draw_row(c, cells, top, header=False):
    # Like the real export: header cells and the short columns stay on one line (the PDF keeps
    # the full string even where Sheets clips it); long answers wrap.
    wrapped = [
        [t.replace("\n", " ")] if header or i < 4 else wrap(t, COLS[i + 1] - COLS[i] - 2 * PAD)
        for i, t in enumerate(cells)
    ]
    height = max(len(w) for w in wrapped) * LEAD + 2 * PAD
    center = top - height / 2
    for i, lines in enumerate(wrapped):
        first = center + (len(lines) - 1) * LEAD / 2 - SIZE * 0.35
        for k, line in enumerate(lines):
            if line:
                c.drawString(COLS[i] + PAD, first - k * LEAD, line)
    c.line(COLS[0], top - height, COLS[-1], top - height)
    return top - height


def main():
    out = Path(__file__).with_name("recruiting-table.pdf")
    c = canvas.Canvas(str(out), pagesize=letter)
    c.setFont(FONT, SIZE)
    top = 745
    top = draw_row(c, HEADERS, top, header=True)
    for row in ROWS:
        top = draw_row(c, row, top)
    c.save()


if __name__ == "__main__":
    main()
