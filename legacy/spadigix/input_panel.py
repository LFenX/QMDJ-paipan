import calendar
import datetime

from PyQt6.QtCore import QSignalBlocker, Qt
from PyQt6.QtGui import QFont
from PyQt6.QtWidgets import (
    QComboBox, QGridLayout, QHBoxLayout, QLabel, QLineEdit, QPushButton, QStackedWidget, QVBoxLayout, QWidget,
)

import styles
from widgets import CENTER, icon_button, message, on_click
from spadigix_core import (
    LUNAR_DAY_TEXT_TO_NUMBER, LUNAR_MONTH_TEXT_TO_NUMBER, SIXTY_GANZHI, SOLAR_TERMS,
    build_chart_from_ganzhi, build_chart_from_lunar_date, build_chart_from_solar,
)
from qmdj_paipan import PaipanError, leap_month, lunar_month_days, paipan_now, solar_to_lunar

BEIJING = datetime.timezone(datetime.timedelta(hours=8))
YEARS = tuple(map(str, range(1900, 2101)))
HOURS = tuple(map(str, range(24)))
MINUTES = tuple(map(str, range(60)))
MONTHS = tuple(LUNAR_MONTH_TEXT_TO_NUMBER)
DAYS = tuple(LUNAR_DAY_TEXT_TO_NUMBER)
LAST_LUNAR = solar_to_lunar(datetime.date(2100, 12, 31))
# 老界面按天干分组，不能直接用六十甲子的自然顺序。
PILLARS = [value for index in range(10) for value in SIXTY_GANZHI[index::10]]
HELP = (
    "输入👉：<font color=red>阳历</font> 年，月，日，时，分(<font color=purple>可查范围：1900年2月1日0时0分至2100年12月31日23时59分</font>)。",
    "输入👉：<font color=red>阴历</font> 年，月，日，时辰，节气(<font color=purple>例如癸卯年辛酉月戊寅日壬戌时白露节(气)</font>)。",
    "输入👉：<font color=red>农历</font> 年，月，日，时,分(<font color=purple>例如2023年九月廿二日13时7分</font>)。",
)


def number(text):
    return int(text) if len(text) <= 5 and text.isdecimal() else None


class InputWithComboBox(QWidget):
    def __init__(self, options, solar=False):
        super().__init__()
        self.input_text = QLineEdit()
        self.input_text.setStyleSheet(styles.INPUT)
        self.input_text.setAlignment(CENTER)
        self.input_text.setFixedSize(90, 25)
        self.combo_box = QComboBox()
        self.combo_box.setFixedSize(63, 23)
        self.combo_box.setStyleSheet(styles.COMBO)
        self.combo_box.addItems(options)
        self.combo_box.currentTextChanged.connect(self.input_text.setText)
        self.combo_box.textActivated.connect(self.input_text.setText)
        if not solar:
            self.setFont(QFont("SimSun", 10))
            self.setStyleSheet(styles.INPUT_GROUP)
        self.left_arrow_button = self._arrow("<", -1)
        self.right_arrow_button = self._arrow(">", 1)
        row = QHBoxLayout()
        row.addWidget(self.left_arrow_button)
        row.addWidget(self.combo_box)
        row.addWidget(self.right_arrow_button)
        layout = QVBoxLayout(self)
        layout.addWidget(self.input_text)
        layout.addLayout(row)

    def _arrow(self, text, delta):
        button = QPushButton(text)
        button.setStyleSheet(styles.ARROW)
        button.setFixedWidth(9)
        on_click(button, lambda: self._move(delta))
        return button

    def _move(self, delta):
        index = self.combo_box.currentIndex() + delta
        if 0 <= index < self.combo_box.count():
            self.combo_box.setCurrentIndex(index)

    def sync_selection(self, text):
        with QSignalBlocker(self.combo_box):
            self.combo_box.setCurrentIndex(self.combo_box.findText(text) if text else 0)

    def set_options(self, options):
        # 保留手输的文本，提交时明确提示无效日期，不能静默改成另一日。
        with QSignalBlocker(self.combo_box):
            self.combo_box.clear()
            self.combo_box.addItems(options)
            self.sync_selection(self.input_text.text())


def _page(mode, options):
    page = QWidget()
    grid = QGridLayout()
    grid.setSpacing(0)
    spacer = QLineEdit()
    spacer.setFixedSize(8, 30)
    spacer.setReadOnly(True)
    spacer.setStyleSheet(styles.BORDERLESS)
    grid.addWidget(spacer, 0, 0)
    help_button = icon_button("TTB.png", 19)
    on_click(help_button, lambda: message(HELP[mode], image="TTB.jpg"))
    grid.addWidget(help_button, 0, 1)
    names = "年月日时节" if mode == 1 else "年月日时分"
    page.fields = [InputWithComboBox(items, solar=mode == 0) for items in options]
    for column, (field, name) in enumerate(zip(page.fields, names), 1):
        label = QLabel(name)
        label.setFont(QFont("Microsoft YaHei", 10))
        label.setAlignment(Qt.AlignmentFlag.AlignTop)
        label.setMargin(15)
        grid.addWidget(field, 0, 2 * column)
        grid.addWidget(label, 0, 2 * column + 1)
    if mode == 0:
        layout = QHBoxLayout(page)
        layout.addLayout(grid)
    else:
        page.setLayout(grid)
    return page


class InputPages(QStackedWidget):
    def __init__(self):
        super().__init__()
        solar = _page(0, (YEARS, list(map(str, range(1, 13))), list(map(str, range(1, 32))), HOURS, MINUTES))
        ganzhi = _page(1, (PILLARS, PILLARS, PILLARS, PILLARS, SOLAR_TERMS))
        lunar = _page(2, (YEARS, MONTHS, DAYS, HOURS, MINUTES))
        for page in (solar, ganzhi, lunar):
            self.addWidget(page)
            for field in page.fields:
                field.input_text.textChanged.connect(field.sync_selection)
        self.solar = solar.fields
        self.lunar = lunar.fields
        self.solar[0].input_text.textChanged.connect(self._solar_months)
        self.solar[1].input_text.textChanged.connect(self._solar_days)
        self.lunar[0].input_text.textChanged.connect(self._lunar_months)
        self.lunar[1].input_text.textChanged.connect(self._lunar_days)

    def _solar_months(self):
        start = 2 if number(self.solar[0].input_text.text()) == 1900 else 1
        self.solar[1].set_options([str(m) for m in range(start, 13)])
        self._solar_days()

    def _solar_days(self):
        year, month = (number(f.input_text.text()) for f in self.solar[:2])
        days = 31
        if month in range(1, 13):
            # 年份还没输完时保留 2 月 29 日。
            days = calendar.monthrange(year if year in range(1900, 2101) else 2000, month)[1]
        self.solar[2].set_options([str(d) for d in range(1, days + 1)])

    def _lunar_months(self):
        year = number(self.lunar[0].input_text.text())
        months = list(MONTHS)
        if year in range(1900, 2101):
            leap = leap_month(year)
            if leap:
                months.insert(leap, "闰" + MONTHS[leap - 1])
        self.lunar[1].set_options(months)
        self._lunar_days()

    def _lunar_days(self):
        year = number(self.lunar[0].input_text.text())
        text = self.lunar[1].input_text.text()
        month = LUNAR_MONTH_TEXT_TO_NUMBER.get(text.removeprefix("闰"))
        days = 30
        if year in range(1900, 2101) and month:
            try:
                days = lunar_month_days(year, month, text.startswith("闰"))
            except PaipanError:
                days = 0
            if (year, month) == (LAST_LUNAR["year"], LAST_LUNAR["month"]):
                days = min(days, LAST_LUNAR["day"])
        self.lunar[2].set_options(DAYS[:days])

    @staticmethod
    def now():
        return datetime.datetime.now(BEIJING)

    def fill_now(self):
        now = self.now()
        if self.currentIndex() == 0:
            values = (now.year, now.month, now.day, now.hour, now.minute)
        elif self.currentIndex() == 1:
            chart = paipan_now(now)
            pillars = chart["pillars"]
            values = (pillars["year"], pillars["month"], pillars["day"], pillars["hour"], chart["jieqi"])
        else:
            lunar = solar_to_lunar(now.date())
            month = ("闰" if lunar["is_leap_month"] else "") + MONTHS[lunar["month"] - 1]
            values = (lunar["year"], month, DAYS[lunar["day"] - 1], now.hour, now.minute)
        for field, value in zip(self.currentWidget().fields, values):
            field.input_text.setText(str(value))

    def chart(self):
        values = [field.input_text.text() for field in self.currentWidget().fields]
        if not any(values):
            raise ValueError("施主，”巧妇难为无米之炊“，您得输入点东西我才能为您运算啊。")
        if not all(values):
            if self.currentIndex() == 1:
                raise ValueError("您输入的阴历时间信息格式不正确哟，请完整输入所有时间信息。")
            raise ValueError("请完整输入所有时间信息。")
        if self.currentIndex() == 0:
            parsed = [number(text) for text in values]
            if None in parsed:
                raise ValueError("请用数字输入公历年、月、日、时、分。")
            return build_chart_from_solar(*parsed)
        if self.currentIndex() == 1:
            if not all(s in SIXTY_GANZHI for s in values[:4]) or values[4] not in SOLAR_TERMS:
                raise ValueError("输入的阴历时间不存在(请检查干支是否在六十干支里，节气是否在二十四节气里)，请重新输入!")
            return build_chart_from_ganzhi(*values)

        year, month, day, hour, minute = values
        year, hour, minute = map(number, (year, hour, minute))
        if None in (year, hour, minute):
            raise ValueError("请用数字输入农历年、时、分。")
        month_number = LUNAR_MONTH_TEXT_TO_NUMBER.get(month.removeprefix("闰"))
        day_number = LUNAR_DAY_TEXT_TO_NUMBER.get(day)
        if not month_number or not day_number:
            raise ValueError("请选择有效的农历月和日，例如闰六、初八。")
        return build_chart_from_lunar_date(year, month_number, day_number, hour, minute,
                                           is_leap_month=month.startswith("闰"))

    def clear(self):
        for i in range(self.count()):
            for field in self.widget(i).fields:
                field.input_text.clear()
