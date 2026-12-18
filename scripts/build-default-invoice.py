#!/usr/bin/env python3
"""Собирает шаблон счёта TourBoard по умолчанию (server/templates/invoice-default.docx).

Метки те же, что в договоре ({{агентство.инн}}, {{заказчик.фио}} …), плюс раздел {{счет.*}}
и цикл {{#позиции}} … {{/позиции}}. Список меток: server/crm/documents.js.

Запуск: python3 scripts/build-default-invoice.py  (нужен python-docx).
"""
import os

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

OUT = os.path.join(os.path.dirname(__file__), "..", "server", "templates", "invoice-default.docx")

doc = Document()
for section in doc.sections:
    section.top_margin = Cm(1.5)
    section.bottom_margin = Cm(1.5)
    section.left_margin = Cm(2)
    section.right_margin = Cm(1.5)
normal = doc.styles["Normal"]
normal.font.name = "Arial"
normal.font.size = Pt(9)
normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Arial")
normal.paragraph_format.space_after = Pt(2)


def borders(table, inside=True):
    el = OxmlElement("w:tblBorders")
    edges = ("top", "left", "bottom", "right") + (("insideH", "insideV") if inside else ())
    for edge in edges:
        b = OxmlElement(f"w:{edge}")
        b.set(qn("w:val"), "single")
        b.set(qn("w:sz"), "4")
        b.set(qn("w:color"), "000000")
        el.append(b)
    table._tbl.tblPr.append(el)


def para(text="", bold=False, size=None, align=WD_ALIGN_PARAGRAPH.LEFT, space_before=0, italic=False):
    p = doc.add_paragraph()
    p.alignment = align
    if space_before:
        p.paragraph_format.space_before = Pt(space_before)
    if text:
        r = p.add_run(text)
        r.bold = bold
        r.italic = italic
        if size:
            r.font.size = Pt(size)
    return p


def cell_text(cell, text, bold=False, size=9, align=WD_ALIGN_PARAGRAPH.LEFT):
    cell.text = ""
    p = cell.paragraphs[0]
    p.alignment = align
    r = p.add_run(text)
    r.bold = bold
    r.font.size = Pt(size)


def widths(table, values):
    table.autofit = False
    for j, w in enumerate(values):
        table.columns[j].width = Cm(w)
        for row in table.rows:
            row.cells[j].width = Cm(w)


# Банковские реквизиты получателя
bank = doc.add_table(rows=4, cols=4)
bank.alignment = WD_TABLE_ALIGNMENT.CENTER
borders(bank)
widths(bank, [5, 5, 2, 5.5])
a = bank.cell(0, 0).merge(bank.cell(1, 1))
cell_text(a, "{{агентство.банк}}")
a.add_paragraph().add_run("Банк получателя").font.size = Pt(7)
cell_text(bank.cell(0, 2), "БИК")
cell_text(bank.cell(0, 3), "{{агентство.бик}}")
cell_text(bank.cell(1, 2), "К/с №")
cell_text(bank.cell(1, 3), "{{агентство.кс}}")
cell_text(bank.cell(2, 0), "ИНН {{агентство.инн}}")
cell_text(bank.cell(2, 1), "КПП {{агентство.кпп}}")
r = bank.cell(2, 2).merge(bank.cell(3, 2))
cell_text(r, "Р/с №")
r = bank.cell(2, 3).merge(bank.cell(3, 3))
cell_text(r, "{{агентство.рс}}")
p = bank.cell(3, 0).merge(bank.cell(3, 1))
cell_text(p, "{{агентство.наименование}}")
p.add_paragraph().add_run("Получатель").font.size = Pt(7)

para()
para("Счёт на оплату № {{счет.номер}} от {{счет.дата}}", bold=True, size=14, space_before=6)

info = doc.add_table(rows=3, cols=2)
widths(info, [3, 14.5])
cell_text(info.cell(0, 0), "Исполнитель:")
cell_text(
    info.cell(0, 1),
    "{{агентство.наименование}}, ИНН {{агентство.инн}}{{#агентство.кпп}}, КПП {{агентство.кпп}}{{/агентство.кпп}}, "
    "адрес: {{агентство.адрес}}",
    bold=True,
)
cell_text(info.cell(1, 0), "Заказчик:")
cell_text(info.cell(1, 1), "{{заказчик.фио}}{{#заказчик.телефон}}, тел. {{заказчик.телефон}}{{/заказчик.телефон}}", bold=True)
cell_text(info.cell(2, 0), "Основание:")
cell_text(
    info.cell(2, 1),
    "{{#договор.номер}}Договор о реализации туристского продукта № {{договор.номер}} от {{договор.дата}}"
    "{{/договор.номер}}{{^договор.номер}}Заявка на бронирование{{#бронь.номер}} № {{бронь.номер}}{{/бронь.номер}}"
    "{{/договор.номер}}",
)
para()

items = doc.add_table(rows=2, cols=5)
items.alignment = WD_TABLE_ALIGNMENT.CENTER
borders(items)
widths(items, [1, 10.5, 1.5, 1.5, 3])
for j, h in enumerate(["№", "Туристические услуги", "Кол-во", "Ед.", "Сумма, руб."]):
    cell_text(items.cell(0, j), h, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
cell_text(items.cell(1, 0), "{{#позиции}}{{номер}}", align=WD_ALIGN_PARAGRAPH.CENTER)
cell_text(items.cell(1, 1), "{{наименование}}")
cell_text(items.cell(1, 2), "1", align=WD_ALIGN_PARAGRAPH.CENTER)
cell_text(items.cell(1, 3), "шт.", align=WD_ALIGN_PARAGRAPH.CENTER)
cell_text(items.cell(1, 4), "{{сумма}}{{/позиции}}", align=WD_ALIGN_PARAGRAPH.RIGHT)

totals = doc.add_table(rows=3, cols=2)
widths(totals, [14.5, 3])
for i, (label, value) in enumerate(
    [("Итого:", "{{счет.сумма}}"), ("Без налога (НДС)", "—"), ("Итого к оплате:", "{{счет.сумма}}")]
):
    cell_text(totals.cell(i, 0), label, bold=True, align=WD_ALIGN_PARAGRAPH.RIGHT)
    cell_text(totals.cell(i, 1), value, bold=True, align=WD_ALIGN_PARAGRAPH.RIGHT)

para("Всего наименований {{счет.позиций}}, на сумму {{счет.сумма}}", space_before=4)
para("{{счет.сумма_прописью}}", bold=True)
para()

sign = doc.add_table(rows=2, cols=3)
widths(sign, [5, 6, 6.5])
cell_text(sign.cell(0, 0), "Руководитель", bold=True)
cell_text(sign.cell(0, 1), "____________________")
cell_text(sign.cell(0, 2), "/ {{агентство.подписант_фио}} /")
cell_text(sign.cell(1, 0), "Ответственный менеджер", bold=True)
cell_text(sign.cell(1, 1), "____________________")
cell_text(sign.cell(1, 2), "/ {{менеджер.фио}} /")
para()

note = doc.add_table(rows=1, cols=1)
borders(note)
c = note.cell(0, 0)
cell_text(c, "Оплата счёта означает согласие с условиями оказания услуг и договора.", bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
p = c.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("Сообщите менеджеру об оплате: без этого наличие брони не гарантируется.")
r.bold = True
p = c.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = p.add_run("Счёт действителен до {{счет.оплатить_до}}.")
r.bold = True

para("В стоимость услуг включено:", bold=True, space_before=6)
para("{{тур.состав}}")
para("Способы оплаты:", bold=True, space_before=6)
para("1) безналичным платежом по реквизитам, указанным в счёте, в любом банке или в мобильном приложении банка;")
para("2) наличными или картой в офисе{{#агентство.адрес_офиса}} по адресу: {{агентство.адрес_офиса}}{{/агентство.адрес_офиса}}.")
para(
    "В назначении платежа укажите номер счёта. Если счёт оплачивается частями, сообщите менеджеру о каждом платеже.",
    italic=True,
    space_before=4,
)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
doc.save(OUT)
print("saved", os.path.abspath(OUT))
