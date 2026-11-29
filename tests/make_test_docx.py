"""Makes a SYNTHETIC Word file for the reading-piece upload tests (never the real pieces)."""
import sys
from docx import Document
def make(path, title='Test Piece Title', paras=3):
    d = Document()
    d.add_heading(title, 1)
    for i in range(paras):
        p = d.add_paragraph(f'TEST-ONLY synthetic paragraph {i + 1}. The quick brown fox jumps over the lazy dog.')
        if i == 0: p.add_run().add_break(); p.add_run('Second line of paragraph one.')
    d.add_paragraph('')
    t = d.add_table(rows=1, cols=2); t.cell(0, 0).text = 'TEST-ONLY cell A'; t.cell(0, 1).text = 'TEST-ONLY cell B'
    d.save(path)
if __name__ == '__main__':
    make(sys.argv[1] if len(sys.argv) > 1 else '/tmp/mcrc_test_piece.docx')
