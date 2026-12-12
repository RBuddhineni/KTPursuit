"""Regenerates resume-layout.pdf and resume-two-column.pdf. resume-layout.pdf is a synthetic resume (invented person) in a common real-world
layout: right-aligned locations and dates, bulleted lines, several sections.

Run: python3 tests/fixtures/make_resume_layout.py  (needs reportlab)
"""
from pathlib import Path
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

LEFT, RIGHT = 54, 558


def main():
    out = Path(__file__).with_name("resume-layout.pdf")
    c = canvas.Canvas(str(out), pagesize=letter)
    y = 740

    def line(text, size=10, bold=False, right=None, indent=0, gap=13):
        nonlocal y
        c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        c.drawString(LEFT + indent, y, text)
        if right:
            c.setFont("Helvetica-Oblique" if not bold else "Helvetica-Bold", size)
            c.drawRightString(RIGHT, y, right)
        y -= gap

    line("Taylor Sample", size=16, bold=True, gap=18)
    line("taylor.sample@example.com | (555) 010-9999 | linkedin.com/in/taylor-sample-example", size=9, gap=20)

    line("EDUCATION", bold=True, gap=14)
    line("University of Michigan", bold=True, right="Ann Arbor, MI")
    line("B.S. in Data Science, Minor in Business", right="Expected May 2027", gap=20)

    line("WORK EXPERIENCE", bold=True, gap=14)
    line("Example Analytics Co.", bold=True, right="Chicago, IL")
    line("Data Science Intern", right="May 2025 – Aug 2025")
    line("• Built a churn model in Python (scikit-learn) that flagged 12% more at-risk accounts.", indent=10)
    line("• Automated weekly reporting with SQL and Tableau, saving the team 5 hours a week.", indent=10, gap=16)
    line("Michigan Example Lab", bold=True, right="Ann Arbor, MI")
    line("Undergraduate Research Assistant", right="Sep 2024 – Present")
    line("• Cleaned and analyzed survey data for 3,000 respondents using R and Pandas.", indent=10)
    line("• Co-authored a poster presented at the department research symposium.", indent=10, gap=16)
    line("Sample Coffee Shop", bold=True, right="Ann Arbor, MI")
    line("Shift Lead", right="Jun 2023 – Apr 2024")
    line("• Trained 6 new baristas and managed the closing shift.", indent=10, gap=20)

    line("LEADERSHIP", bold=True, gap=14)
    line("Kappa Theta Pi, Professional Technology Fraternity", bold=True, right="Jan 2024 – Present")
    line("VP of Professional Development", gap=13)
    line("• Organized 8 resume workshops and a mock-interview night for 60 members.", indent=10, gap=20)

    line("PROJECTS", bold=True, gap=14)
    line("Course Review Dashboard | React, Node.js, PostgreSQL", bold=True, right="Winter 2025")
    line("• Built a dashboard that summarizes 10,000 course reviews.", indent=10, gap=20)

    line("SKILLS", bold=True, gap=14)
    line("Languages: Python, R, SQL, JavaScript   Tools: Pandas, scikit-learn, Tableau, Git, React")
    c.save()


def two_column():
    """A sidebar layout: contact, skills and education on the left; experience on the right."""
    out = Path(__file__).with_name("resume-two-column.pdf")
    c = canvas.Canvas(str(out), pagesize=letter)
    left = [("Morgan Placeholder", 14, True), ("morgan@example.com", 9, False), ("", 9, False),
            ("EDUCATION", 10, True), ("University of Michigan", 9, False), ("B.S.E. Computer Engineering", 9, False),
            ("Class of 2026", 9, False), ("", 9, False), ("SKILLS", 10, True), ("C++, Python, Verilog", 9, False),
            ("Embedded Systems, Linux", 9, False), ("MATLAB, Git", 9, False)]
    right = [("EXPERIENCE", 11, True),
             ("Firmware Engineering Intern", 10, True), ("Example Devices Inc. | May 2025 – Aug 2025", 9, False),
             ("• Wrote C++ drivers for a motor controller board.", 9, False),
             ("• Cut boot time by 30% by reworking startup code.", 9, False),
             ("Instructional Aide, EECS 270", 10, True), ("University of Michigan | Jan 2025 – Present", 9, False),
             ("• Hold weekly office hours for 200 students.", 9, False),
             ("PROJECTS", 11, True),
             ("Line-Following Robot | Fall 2024", 10, True),
             ("• Built a PID-controlled robot on a microcontroller.", 9, False)]
    for col, x in ((left, 40), (right, 230)):
        y = 740
        for text, size, bold in col:
            c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
            if text:
                c.drawString(x, y, text)
            y -= size + 6
    c.save()


if __name__ == "__main__":
    main()
    two_column()
