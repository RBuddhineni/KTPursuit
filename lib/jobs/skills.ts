// Skill vocabulary for pulling skills out of live job descriptions (which don't come with
// a clean skills list). Names match what the resume extractor produces.
const SKILLS = [
  "Python", "Java", "JavaScript", "TypeScript", "C++", "C#", "Go", "Rust", "Ruby", "Scala", "Kotlin", "Swift",
  "SQL", "R", "MATLAB", "React", "Angular", "Vue", "Node.js", "Next.js", "HTML", "CSS", "GraphQL", "REST",
  "Git", "Linux", "AWS", "GCP", "Azure", "Docker", "Kubernetes", "Terraform", "Spark", "Hadoop", "Kafka",
  "PyTorch", "TensorFlow", "scikit-learn", "Pandas", "NumPy", "Machine Learning", "Deep Learning", "NLP",
  "Computer Vision", "Statistics", "Probability", "Data Structures", "Algorithms", "Distributed Systems",
  "Tableau", "Power BI", "Excel", "Figma", "Sketch", "User Research", "Prototyping", "Wireframing",
  "Product Strategy", "Agile", "Scrum", "A/B Testing", "Networking", "Cryptography", "Penetration Testing",
  "SIEM", "Embedded Systems", "Verilog", "iOS", "Android",
];

const PATTERNS = SKILLS.map((s) => ({
  skill: s,
  re: new RegExp(`(?:^|[^a-z0-9+#])${s.toLowerCase().replace(/[.+#/]/g, (c) => `\\${c}`)}(?![a-z0-9+#])`, "i"),
}));

export function extractSkills(text: string, limit = 10): string[] {
  const found: string[] = [];
  for (const { skill, re } of PATTERNS) {
    // Single-letter languages are too ambiguous in prose ("R&D", "C-suite") unless clearly listed.
    if ((skill === "R" || skill === "Go") && !new RegExp(`\\b${skill}\\b(?:,| programming| language)`).test(text)) continue;
    if (re.test(text)) found.push(skill);
    if (found.length >= limit) break;
  }
  return found;
}
