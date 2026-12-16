// Builds small real PDFs, so resume tests run the actual parser.

const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

/** One string[] of lines per page. `encrypted` needs a password nobody has. */
export function makePdf(pages: string[][], opts: { encrypted?: boolean } = {}): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body); // returns the 1-based object number
  const font = 3;
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // pages, filled in below
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = pages.map((lines) => {
    const text = `BT /F1 11 Tf 14 TL 50 780 Td ${lines.map((l) => `(${escape(l)}) Tj T*`).join(" ")} ET`;
    const content = add(`<< /Length ${Buffer.byteLength(text, "latin1")} >>\nstream\n${text}\nendstream`);
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`);
  });
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] >>`;
  let trailer = "";
  if (opts.encrypted) {
    const hex = (byte: string) => byte.repeat(32);
    const n = add(`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${hex("a7")}> /U <${hex("5c")}> >>`);
    trailer = ` /Encrypt ${n} 0 R /ID [<${"11".repeat(16)}> <${"11".repeat(16)}>]`;
  }

  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(out, "latin1");
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${trailer} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export const RESUME_PAGES = [
  ["Jane Doe", "jane.doe@example.org  +91 98765 43210", "Education", "B.E. Computer Engineering, 2027", "Skills: React, Docker, PostgreSQL"],
  ["Projects", "Study planner: a web app used by 40 classmates, built with React and FastAPI", "Experience", "Summer intern, backend team"],
];
