from PyQt6.QtCore import Qt
from PyQt6.QtGui import QFont
from PyQt6.QtWidgets import QFrame, QGridLayout, QHBoxLayout, QLabel, QLineEdit, QTextBrowser

import styles
from widgets import CENTER

NAMES = (("巽四", "离九", "坤二"), ("震三", "中宫", "兑七"), ("艮八", "坎一", "乾六"))


def _box(width, *, circle=False, multiline=False, plus=False):
    widget = QTextBrowser() if multiline else QLineEdit()
    if multiline:
        widget.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
    widget.setStyleSheet(styles.CIRCLE if circle else styles.BORDERLESS)
    widget.setReadOnly(True)
    widget.setAlignment(CENTER)
    widget.setFixedSize(width, 45)
    font = QFont("SimSun", 18 if plus else 11)
    font.setBold(plus)
    widget.setFont(font)
    return widget


def _label(text):
    label = QLabel(text)
    label.setStyleSheet(styles.PALACE)
    label.setFont(QFont("Microsoft YaHei", 15))
    label.setAlignment(CENTER)
    return label


def _centered(widget):
    row = QHBoxLayout()
    row.addWidget(widget)
    return row


def _middle(grid):
    star = _box(45, circle=True)
    earth = _box(53)
    # 旧版空白框为“寄二”和“中宫”之间的间距占位。
    spacer = _box(50)
    spacer.setStyleSheet("background-color: transparent;" + styles.BORDERLESS)
    grid.addWidget(spacer, 2, 1, 1, 3)
    for row, field in enumerate((star, earth)):
        field.setAlignment(Qt.AlignmentFlag.AlignHCenter)
        grid.addLayout(_centered(field), row, 1, 1, 3)
    grid.addWidget(_label("寄二"), 2, 0)
    return star, earth


def _outer(grid, kun):
    god, door, star = _box(45, circle=True), _box(50), _box(45, circle=True)
    # 坤二地盘始终有两行，天盘转到任一外宫时也可能有两行。
    earth = _box(53, multiline=kun)
    heaven = _box(53, multiline=True)
    plus = _box(20, plus=True)
    grid.addWidget(god, 0, 0)
    grid.addWidget(door, 2, 0)
    grid.addWidget(star, 0, 4)
    grid.addLayout(_centered(earth), 1, 3, 1, 2)
    grid.addLayout(_centered(heaven), 1, 0, 1, 2)
    grid.addWidget(plus, 1, 2)
    return god, door, star, earth, heaven, plus


class Board(QHBoxLayout):
    def __init__(self):
        super().__init__()
        self.boxes = {}
        grid = QGridLayout()
        grid.setAlignment(Qt.AlignmentFlag.AlignVCenter)
        grid.setSpacing(0)
        for row, names in enumerate(NAMES):
            for col, name in enumerate(names):
                frame = QFrame()
                frame.setFrameShape(QFrame.Shape.Box)
                frame.setLineWidth(2)
                frame.setMidLineWidth(2)
                frame.setFixedSize(235, 200)
                frame.setObjectName("customFrame")
                frame.setStyleSheet(styles.frame(row, col))
                inner = QGridLayout()
                fields = _middle(inner) if name == "中宫" else _outer(inner, name == "坤二")
                inner.addWidget(_label(name), 2, 4)
                frame.setLayout(inner)
                grid.addWidget(frame, row, col)
                for index, field in enumerate(fields, 1):
                    self.boxes[f"output_{row}_{col}_{index}"] = field
        self.addLayout(grid)

    def render(self, values):
        # 避免 clear 重置 QTextBrowser 的段落格式，单行与加号保持居中。
        for name, text in values.items():
            field = self.boxes[name]
            if isinstance(field, QTextBrowser):
                style = styles.BORDERLESS if "\n" in text else styles.SINGLE_LINE
                if field.styleSheet() != style:
                    field.setStyleSheet(style)
            field.setText(text)

    def clear(self):
        for field in self.boxes.values():
            field.clear()
