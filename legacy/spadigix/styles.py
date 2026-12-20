BORDERLESS = "border: none;"
INPUT = "border: 2px solid gray;"
INPUT_GROUP = "background-color: white;" + INPUT
COMBO = """
    QComboBox {
        background-color: white; color: black; border: 1px solid #CCC; padding: 2px 0 2px 3px;
    }
    QComboBox::drop-down { width: 17px; }
    QComboBox::down-arrow { }
"""
ARROW = """
    QPushButton { background-color: white; color: black; border: 1px solid gray; border-radius: 2px; }
    QPushButton:hover { background-color: white; color: red; }
"""
HEADER = "background-color: rgb(173, 216, 230); border: 2px solid gray; padding-left: 18px;"
CIRCLE = "background-color: rgb(192,192,192); color: black; border-radius: 22px; border: none;"
PALACE = "font-weight: bold; border: none;"
SINGLE_LINE = "border: none; padding-top: 10px;"
LOGIN_FORM = "QLineEdit { border: 2px solid gray; border-radius: 12px; }"
LOGIN_FIELD = "padding-left: 18px;"
LOGIN_BUTTON = "background-color: rgb(173, 216, 230); color: black;"
TITLE = "color: rgb(255,255,155);"
WHITE = "color: white;"
RED = "color: red;"
FORGOT = "background: transparent; color: white;"
DIALOG = """
    QMessageBox { background-color: rgb(173, 216, 230); }
    QLabel { margin-top: 12px; color: red; font-size: 13px; text-align: center; }
    QPushButton { background-color: #FF5733; color: white; border: none; padding: 10px 20px; border-radius: 5px; }
    QPushButton:hover { background-color: #FF844D; }
"""


def toolbar(background="white", color="black", hover="purple"):
    return f"""
        QPushButton {{
            background-color: {background}; color: {color}; border: 3px solid gray;
            border-radius: 10px; padding: 6px; border-style: outset;
        }}
        QPushButton:hover {{ background-color: {hover}; color: white; }}
    """


def frame(row, col):
    # 内边只由相邻两宫中的一侧画黑色虚线，另一侧留白以保持原有间距。
    outer = "2px solid black"
    inner = "1.5px dashed black"
    gap = "1.5px dashed white"
    return f"""
        QFrame#customFrame {{
            border-left: {outer if col == 0 else inner};
            border-right: {outer if col == 2 else gap};
            border-top: {outer if row == 0 else inner};
            border-bottom: {outer if row == 2 else gap};
            background-color: transparent;
        }}
    """
