#!/usr/bin/env python3
"""奇门遁甲（时家）排盘接口。单文件，只用 Python 3.9+ 标准库，复制走就能用。

作为模块：
    from qmdj_paipan import paipan_solar, paipan_lunar, paipan_ganzhi, paipan_now
    paipan_solar(2023, 11, 4, 15, 30)
    paipan_lunar(2025, 6, 8, 10, 0, is_leap_month=True)      # 闰六月初八
    paipan_ganzhi("癸卯", "壬戌", "丙寅", "丙申", "霜降")

命令行：
    python qmdj_paipan.py solar 2023 11 4 15 30
    python qmdj_paipan.py lunar 2025 6 8 10 --leap --json
    python qmdj_paipan.py ganzhi 癸卯 壬戌 丙寅 丙申 霜降
    python qmdj_paipan.py now

HTTP 服务（默认只监听本机）：
    python qmdj_paipan.py serve --port 8765
    GET  /api/paipan/solar?year=2023&month=11&day=4&hour=15&minute=30
    POST /api/paipan/lunar   {"year":2025,"month":6,"day":8,"hour":10,"is_leap_month":true}

返回结构见 https://qmdj.lfen.ink/#paipan
排盘规则见 https://qmdj.lfen.ink/guide
出错时抛 PaipanError，message 可直接给用户看。
"""
from __future__ import annotations

import datetime as _dt
import json
import sys
from bisect import bisect_right
from functools import lru_cache
from urllib.parse import parse_qsl, urlsplit

__version__ = "1.0.0"
__all__ = [
    "PaipanError", "paipan_solar", "paipan_lunar", "paipan_ganzhi", "paipan_now",
    "solar_to_lunar", "lunar_to_solar", "leap_month", "lunar_month_days", "format_text",
]

STEMS = "甲乙丙丁戊己庚辛壬癸"
BRANCHES = "子丑寅卯辰巳午未申酉戌亥"
ZODIAC = "鼠牛虎兔龙蛇马羊猴鸡狗猪"
GANZHI = tuple(STEMS[i % 10] + BRANCHES[i % 12] for i in range(60))
# Calendar-year order, two per month; 夏至 (index 11) to 大雪 (index 22) is the 阴遁 half.
TERMS = (
    "小寒", "大寒", "立春", "雨水", "惊蛰", "春分", "清明", "谷雨", "立夏", "小满", "芒种", "夏至",
    "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至",
)
YUAN = ("上元", "中元", "下元")
# 定局: the 局 number for 上元/中元/下元 of each term.
JU = dict(zip(TERMS, (
    "285", "396", "852", "963", "174", "396", "417", "528", "417", "528", "639", "936",
    "825", "714", "258", "147", "936", "714", "693", "582", "693", "582", "471", "174",
)))

# Palaces are indexed 0-8 for 1-9 throughout.
PALACES = ("坎一", "坤二", "震三", "巽四", "中五", "乾六", "兑七", "艮八", "离九")
GRID = ((2, 1), (0, 2), (1, 0), (0, 0), (1, 1), (2, 2), (1, 2), (2, 0), (0, 1))
RING = (0, 7, 2, 3, 8, 1, 6, 5)  # clockwise, without the centre
RING_AT = {palace: i for i, palace in enumerate(RING)}
CENTRE, KUN = 4, 1
YIQI = ("甲子戊", "甲戌己", "甲申庚", "甲午辛", "甲辰壬", "甲寅癸", "丁", "丙", "乙")
GODS = ("值符", "螣蛇", "太阴", "六合", "白虎", "玄武", "九地", "九天")
STARS = ("天蓬", "天芮", "天冲", "天辅", "天禽", "天心", "天柱", "天任", "天英")
DOORS = ("休", "生", "伤", "杜", "景", "死", "惊", "开")  # in RING order

FIRST_YEAR, LAST_YEAR = 1900, 2100
_FIRST_SOLAR, _LAST_SOLAR = _dt.date(1900, 2, 1), _dt.date(2100, 12, 31)
# One word per year from 1900, packed from data/calendar_1900_2100.json (the tests compare them):
# three base-36 digits for each of the 24 terms, day of the month * 1440 + minute of the day,
# then MMDD of 正月初一, the leap month (0 none, a-c for 10-12),
# then each lunar month in order, 1 for 30 days and 0 for 29, the leap month right after its namesake.
_CALENDAR = """
    6rfn4k533lkp71xns2674n7r717obg792opf8umqbo9aqqmv9esqhwa3pqw793rpmz8qvp4h013180100101101101
    715ne45crlu87bmo1n6gwnhd7b2ol47j0oz394jqlb9kmqwj9omqrkadir5y9dmpwt90spec02190010010101110
    7b3nnz5mqm437ljobg6qpnr47kqout7sjp8r9dyqux9tyr659xyr17amxrfn9n5q6n9ahpob02080101001010111
    7kvny15wjme47vaole70do0y7udp4k827pig9nor4ma3rrfta7uravawtrpb9x1qg99kbpxw012950101001001101
    7upo7l66cmno713nqy666n6i706oa4780oo38tjqad99nqlo9dpqgsa2nqv792spm38q1p3p02160110100100110
    70fndf5c3ltk7axo0x6g2ngj7a2ok77htoy3937qk99j8qvg9n9qqhac7r4v9cdpvs8zmpdf02040110110010101
    7a1nn75lrm3e7kooas6pvnqf7jwou07rop7t9d3qtw9t3r519x4r02am2rei9maq5h99lpn5012540110101010101
    7jznwu5vmmcy7ufok86zinzt7thp3f818pha9mnr3ha2nrera6qr9wavqrof9w0qfg9jbpx302130010101101010
    7tpo6s65bmmt701nq3653n5n6z2o9a76von78sbq9e98eqkk9cgqfma1equ091mpky8ovp2l02020100110101101
    6z9nca5awlse79onzo6etnf978uoiw7gpowt927qj09iaqu79maqp8ab7r3m9bdpuk8ympc7012220100101011101
    791nly5krm247jko9e6omnox7ijosi7q8p6c9blqsi9rlr3r9vmqyuaklrdb9ktq4a984plz02100010010101110
    7iknvr5uambw7t2oj66y4nyn7s0p267zppfz9l4r24a18rdca5dr8hauermy9umqdv9hvpvh013061010010011011
    7s7o5563tml76yknoh63on406xno7l75folg8qwq7p971qj19b5qe7a06qsp90epjo8nmp1802180101001001101
    6xxnav59ilqw788ny56dbndq77aohd7f1ov990eqhf9gfqso9kiqnsa9jr2a99tptb8x5pay02060110100100101
    77inkn5j5m0p7hvo7y6mxnnh7gwor17onp4u9a3qqy9q5r259u8qx9ajarbt9jmq2w971pkm012651101010100101
    7hgnub5t1mab7roohf6wlnws7qep0a7y4pe59jjr0e9znrbqa3tr6zaswrll9t9qcp9gnpuf02140101101010100
    7r3o4562pmk56xdnna629n2o6w1o6573pok08p5q6995aqhk99gqcq9yjqr98yupi98m6ozy02030110101101010
    6wln9p589lps770nx16c1nch75xofy7dnotq8z2qfv9f6qr59jbqmca8er0v98oprw8w0p9l012321001011011010
    76gnjc5i5lzg7gwo6p6lxnm57fqopl7nap3b98kqpf9ojr0p9snqvxahsrak9i6q1q95mpjh02110100101011011
    7g3nt85rrm9b7qhogj6vgnvy7p9ozf7wwpd59i8qz89yaraga2fr5narlrk99rzqbd9fdpt3020170100100110111
    7pso2s61emis6w3nlz612n1f6uzo4x72qoir8o6q4y94aqg998eqbg9xhqq08xsph38l6oys02200010010010111
    6vln8i578loj75xnvq6awnb874soes7chosn8xuqeu9dvqq39hxql7a6yqzq979pqs8unp8j02080101001001011
    754nib5gulyg7flo5o6kmnl47egoom7m6p2e97lqoj9npqzs9ruquxagxr9g9h9q0j94mpi8012851011001001011
    7f1nry5qom7z7pcof46u9nuh7o2oxx7vqpbq9h6qy09xcr9fa1lr4raqrrje9r4qah9egps502160011010100101
    7oto1s60dmhr6v0nkw5zxn0a6tpo3s71dohn8mtq3x930qfb979qam9wgqp88wtpga8k4oxx02050011011010100
    6uhn7k560lnj74nnuo69mna373hodk7b8ord8woqdk9cvqox9h4qk7a6bqyv96qppz8u4p7o012441010110110101
    74inhc5g2lxa7eno4d6jinjo7d8on27ktp0t965qn09m8qyd9qfqtqafor8i9g7pzr93qphl02130001010110110
    7e8nrb5pum7a7oeoeb6t6ntj7mtowv7ucpam9fpqws9vvr85a05r3gapfri69pwq9d9depr602020100101010111
    7nvo0w5zgmgv6u1njw5yumz46sjo2g705og68lkq2e91rqdt961q959v9qnu8vppf08j5owr012320100100101111
    6tmn6i558lmi73vntm68rn8y72gocb79yoq08v7qc59b8qnh9ffqisa4nqxh953poo8skp6g02100010010010111
    732ng85erlwb7dgo3h6idnit7c2om57jmozs94vqlt9kwqx29p4qsbaedr719ewpya92epg3013060110010010110
    7cvnpt5ogm5s7n2ocu6rwns37llovf7t5p939ehqv99ukr6m9ytr1zao2rgr9olq809c4ppt02170110101001010
    7mlnzi5y5mfg6spnih5ximxr6r7o166yroey8k4q15907qci94eq7r9tlqmf8u1pdm8hiove02060111010100101
    6rzn5453lll4727ns7672n7i70toaw78hoon8twqat9a1qm49e9qhda3fqw093upn58rbp4x012650110110101001
    71sneo5dflup7c2o1r6gvnh07aioka7i1oxz93cqk69jfqvj9noqqxacwr5o9depww90wpep02140010110101101
    7benog5n0m4f7lmobh6qenqq7k0ou07rhp7p9ctqtw9szr5b9xcr0qamnrfh9n5q6n9akpod02040001010110110
    7kyny05whmdx6r1ngx5vumw76pknzj6x6od98impzh8yvqay938q6d9skql68t2pcd8giou2012431001001101110
    6qvn3o52dljk70wnql65pn5v6zeo9976yomz8s9q9698dqkl9cnqg0a1yquu92jpm48q2p3x02110100100101110
    70jndm5c2ltj7alo0j6fcnfq78zoj27giowr91vqix9i0qu99mcqpnabpr4h9ccpvu8zxpdp013171100100101101
    7afnne5lym397keoa46p1np77ilose7q3p639biqsc9rrr3v9w6qzdalkre99m7q5m99tpnh02190110010010101
    7kbnx85vvmd36qbnfz5uymv26ognya6vwoc08h8pya8xfq9s91tq599r6qk38rqpbc8f9ot602080110101001010
    6prn2x51dliw6zynpw64on526y9o8a75rolx8r3q82979qjg9bnqewa12qtr91opl18p7p2w012761101101001010
    6zqncn5bclsm79xnzm6enner786ohw7fkovg90rqhj9guqsy9l6qogaalr3f9bbpuu8yypcr02150101101010101
    79inmi5l4m2g7jmo9e6obnoj7htorq7p6p5c9aeqrg9qir2u9uvqybakard89kyq4l98kpmh02050010101101010
    7j3nw75ummc36p4nf05ttmu56nfnxe6uyob28gcpx78wiq8m90vq419q8qiv8qupa78efos2012541010101011011
    6oyn1t50jlhq6z1nop63rn3u6xco7474toks8q2q6x965qib9aeqdp9zpqsj90apjv8nvp1r02130001001011101
    6ygnbk5a3lrk78onyk6dendq76xogx7ecouk8zmqgo9frqs29k3qnga9gr2a9a3ptm8xopbh02020100100101101
    786nl75jqm137i7o806mwnn37geoq87nvp3u997qq29pgr1k9txqx4ajdrc19k0q3d97kpl6012221100100101011
    7i0nuu5thmao6nxndk5slmso6m4nvx6tko9m8evpvv8v2q7e8zgq2x9owqht8pip948d1oqx02100101010010101
    6nhn0k4yylgf6xfnnb623n2h6voo5q736oje8ojq5k94qqh0996qch9ynqre8zbpis8mxp0m012971011010010101
    6xenab58wlq577bnwz6bwnbz75cof37cqosn8y1qet9e7qqb9ilqlva83r0w98vpse8wlpad02170011011001010
    776nk45iplzx7h2o6p6lknlo7exoor7m8p2c97hqok9npr049s6qvoahoran9ieq23962pk002060101101010101
    7glntq5s4m9k6mjncd5r3mrc6kinuf6rwo808d8pu78tiq5q8y1q1b9nkqga8o9p7n8bvopj012750101010110101
    6memz94xxlf56wenm0610n116ugo4471sohn8myq3s932qf997gqat9wyqpu8xopha8lcoz702140010011011010
    6vxn8z57ilow760nvt6annav742odz7bcori8wjqdk9cnqoz9h1qkja6lqzk97epr28v4p9002030101001011011
    75nnip5h5lyi7fio5b6k2nk97dhonc7kvp0v965qn09meqyi9qvqu4aggr979h9q0o94ypim012430101001010111
    7finsc5qzm846lcnaw5pvmpv6j9nt06qno6n8bypsv8s4q4e8wipzz9lzqey8mpp6d8aeoob02120010100101011
    6kymy24wildx6uynks5zimzt6syo2y70cogk8loq2q91wqe796cq9q9vtqoo8wkpg38k7oy0013181010100101010
    6usn7s56dlno74snuh69cn9e72pocf7a0opw8v9qc29bhqnl9fyqj8a5jqyb96bppt8u1p7r02180111010010101
    74mnhi5g6lxd7eko466j3nj47ceom67joozp94vqlx9l4qxj9pnqt8af9r8a9g2pzq93pphm02080011010101010
    7e6nr95pnm726k0n9u5ojmot6hynrx6pco5i8aoprp8qzq3a8vlpyy9l8qe18m2p5i89pond012861010110101010
    6k6mx14vmlcs6tynjk5yimyj6rxo1m6zaof68kiq1b90oqcu955q8i9uqqnn8vmpf78jdox702150101010110101
    6tyn6x55hlmq73tnth68an8e71lobg78vop08u3qb59a9qmo9erqiba4dqxf95app18t4p7302050010010110110
    73qngt5f7lwk7dho376huni07b3oky7ieoyg93pqkn9k1qw99onqrzaecr749f8pyp930pgp012541010010101110
    7dmnqh5p4m696jgn8x5numnr6h3nqp6obo4889kpqg8psq238ubpxs9jxqcw8krp4e88homd02130101001010111
    6j1mw44umlbz6t0nis5ximxq6qto0q6y2oe78j9q0c8zgqbu93zq7h9tnqml8uipe58i9ow402020010100100110
    6sun5v54dllp72rnsg678n7b70ioa877ponl8suq9n990ql59dkqgva38qw2947pnq8s1p5s012131110100100110
    72onfj5e6lvb7cho206gwngv7a5ojt7hcoxa92hqjf9imqv09n5qqqactr5v9dppxg91hpfg02090110110010101
    7c2np65njm4x6htn7l5m8mmh6fjnph6mvo31885pp78ofq0q8szpwe9imqbh8jhp30878okz013070101101010101
    6hsmuq4talai6rmnh85w2mw26pdnz16wnocj8hvpyo8y2qa792jq5u9s4qkz8szpcj8grouj02170010101101010
    6rdn4b52xlk571anqw65pn5q6yxo8p764om68raq8c97iqjx9c1qfma1pqus92lpmc8qdp4b02060100101101101
    70xne05cdltq7amo0e6eznf6788oi27fgovj90rqhq9h4qtf9luqp8abmr4h9ckpw190bpdz012750100101011101
    7atnnm5m8m3b6ggn5x5ksmkp6e1nnn6l9o1686ipne8mspz28rfpuw9h5qa58i3p1q85uojo02150010010101101
    6gdmtc4rsl916q0nfo5udmui6nmnxh6uuob08g3px78wcq8t90zq4l9qrqju8rrpbi8fmotj02030101001001101
    6q7n3951oliy6zvnpi644n466x9o7074fokd8pnq6i95xqi49alqdya0eqta91hpl28pgp37012341101001001101
    705nd05bnlsp79tnz86e1ndv773ogn7e6ou28zbqg99fkqrz9k9qnvaa2r369b2puu8yypcx02110110100100101
    79lnmp5l3m2f6fcn515jmmjq6cqnml6jvo00852pm68lepxu8q4pto9fyq8y8gyp0l84soin013181101010100101
    6ffmse4qxl866p8neu5tlmtl6mrnwe6two9p8ezpvr8v6q7c8zrq359pjqig8qlpa68eiosb02180101101010100
    6p7n2350qlhw6z2nol63fn3d6wko6873nojl8ooq5o94tqh899eqd19z6qsd90apk48o8p2802070101101101010
    6yvnbz5aclrp78jny96ctncz75zoft7d5ot88ycqfc9emqqy9jbqmsa96r239a8ptu8y5pbx012861001011011010
    78snlo5k9m1d6egn3x5iqmim6bwnli6j3nyz84bpl58kkpws8p5psk9evq7t8fuozh83pohk02160100101011011
    6ecmrb4pvl736o5ndq5shmsi6lmnvf6sso8w8dzpv38u9q6q8yvq2h9olqho8pkp9b8dfore02050010010011011
    6o2n164zllgy6xunnj624n276v7o4y72boia8niq4f93tqg398jqby9yeqr98zgpiz8ncp12012541010010010111
    6xynas59flqi77nnx26bwnbq74yoei7c1orw8x7qe49dhqpv9i8qlta83r16994psu8wxpat02130101001001011
    77gnkh5ium046d0n2o5hamhe6aenk96hknxq82tpjy8j5pvo8nxprk9duq6x8exoym82sogm0202a1011001001011
    6dbmq94onl5v6msncd5r1mr16k6ntu6rbo788ciptc8ssq4z8xhq0v9ncqg98ohp828cgoq702200011010100101
    6n4mzy4yjlfl6wonm260un0o6tuo3f70wogt8m0q30929qep96yqam9wuqq28y0phw8m0p0202090011011010100
    6wpn9s583lpd765nvr6a8na9735ocy7a6oqa8veqci9btqo99goqk9a6nqzo97tprh8vsp9l012961010110110100
    76fnjc5hulyz6byn1e5g3mfw691nik6g2nvw818pi38hkptu8mbpps9c8q588dcowz81aof302170101010110110
    6bxmou4nfl4k6lmnb45ptmpq6itnsh6pto5t8avprx8r3q3m8vtpzj9lrqez8mxp6s8awooy02060100101010111
    6llmyp4x1lee6v7nkv5zcmze6sbo216zaof88kcq1990lqcw95dq8v9vdqod8wnpga8kqoyi012750100100101111
    6vgn8b56wlny750nud694n8w722obk792oou8u5qaz9adqmo9f3qioa51qy5967ppz8u8p8502150010010010111
    74wnhw5gclxj6agn005elmek67knhc6emnuq7zspgw8g3psm8kupoi9arq3x8bxovp7zwodv02040011001001011
    6akmnm4m1l3b6k6n9s5odmoc6hdnr16ofo4b89kpqe8ptq228ujpxy9kgqdd8llp5689lond012330110101001010
    6kcmx74vulcx6u1njg5y7mxz6r6o0o6y4odz8j7q048zgqbv947q7v9u5qnc8vbpf58jaoxa02100111010100101
    6tyn7055clmm73gnt267kn7l70ioaa77ionm8soq9t993qlm9e0qhoa43qx795bpp18tap74013180110101100101
    73vngs5f7lwc699myr5ddmd966dnfz6dgntb7ynpfi8f0pra8jupnc99uq2u8b2oup7z2oct02190010110101100
    69ommi4l1l236j4n8i5n8mn26g7npt6n8o3788dppf8ooq178tgpx79jhqcq8kqp4n88somv02070101010110110
    6jimwm4uwlc66sxnii5wwmww6prnzh6wpocq8hupyv8y7qam933q6p9t7qma8ukpea8ipowk012851001001101101
    6thn6d54xlly72xns966wn6l6zoo9476lomd8roq8k982qkf9cxqgja30qw4949po08sbp6702160100100101110
    730nfz5eglvl68imxz5cjmcf65enf16cansb7xdpei8dqpqc8inpmf98qq1z8a0otv7y1oc102050110010010110
    68pmls4k4l1f6i8n7u5mcmmb6f8now6m5o21876po28ngpzr8sapvs9idqbd8jop3c87soll012441101010010101
    6ijmve4u0lb16s3nhg5w6mvw6p1nyh6vwobo8gwpxq8x3q9g91vq5j9rxql58t9pd58heove02120110101001010
    6s3n5453hlko71gnqz65gn5e6yao80757ola8qbq7g96oqj89bkqfaa1oquw931pmv8r5p5302010110110100101
    71uneu5d8lud677mwo5b7mb2642ndn6b1nqw7w7pd28cjpot8hcpkt97dq0c88mos97wooah012220101101010101
    67emk94ivkzv6gxn695kymkp6dsnnb6kpo0m85spms8m3pyl8qwpun9gxqa68i6p22868oka02090010101101010
    6gymu34sfl9p6qgng15ufmue6n6nwv6u0oa18f3pw58vgq7y90fq439qlqjq8rypbp8g2oty012971010101011011
    6qsn3o526lj8705npj644n3v6wwo6b73roji8otq5o957qhj9a5qdra0bqtf91opld8pqp3j02180001001011101
    70cnd75bolsp65mmv059lm9f62fnc069bnpb7uepbi8aspne8fqpjk95wpz887aor87veo9f02070100100101101
    662mj44hdkym6fbn4v5j9mj86c2nlr6iznyx841pkz8kdpwq8p9psu9fgq8j8gwp0m854oiy012651100100101011
    6fwmsr4rbl8b6panek5t6mst6lwnv96spo8g8dqpul8u1q6e8ywq2l9p2qib8qipae8eqosq02140101010010101
    6pin2i50wli16ytno862nn2h6vbo4x723oi48n6q4b93lqg898mqcg9yvqs690apk78ohp2i02030101101001010
    6z7nc95amlrt64lmu258hm8c617nar681nnw7t4pa089iplu8ehpi094npxp861opq7u6o7z012341011010101010
    64xmhr4gdkxd6een3p5iemi36b6nkl6hznxr82ypjv8j8pvp8o4prw9eaq7l8fpozo83wohz02100101011010101
    6eomrr4q3l7b6o2ndl5rymrv6knnub6rfo7f8cepth8sqq598xpq1h9nzqh98pip9e8dsorr013190101010110101
    6okn1j4zylh16xvnn961rn1h6ugo3w71aoh18mcq3692pqf197nqb89xuqqy8zapj18nhp1b02190010010111010
    6y8nb359mlql63jmsu57fm75605n9o670nmy7s3p9688hpl28dfph993lpwx84zooy7t5o7802080101001011011
    63vmgz4fakwj6d8n2s5h5mh369vnji6gonwo81qpir8i3puk8n2pqp9daq6e8epoyg82wogr012860101001010111
    6domql4p4l666n4ncf5r0mqo6jpnt26qho678bhpsc8ruq488wtq0i9n2qga8ojp8d8cpoqm02160010100101011
    6nen0b4yqlfr6wlnly60fn076t2o2n6zuofu8kwq2291dqe296gqae9wtqq78ycpia8mip0j02050101010010011
    6x6na658flpl628mrp562m5x5yrn8d65mnlj7qqp7o876pjk8c8pfu92jpvn841onr7s9o62012540111010010101
    62zmfr4eakv76c5n1d5fzmfl68nni16fgnv880hphe8gtpta8lsppl9c3q5f8dmoxl81xofz02120011010101010
    6cqmpr4o2l576lvnb95pkmpc6i1nrm6opo4p89qpqu8q5q2s8v8pz39lmqez8n9p788bmopo02010101011010101
    6mgmzh4xuley6vonl05zdmz16ruo196yioe98jiq0e8zyqcd952q8p9vfqok8wzpgq8l8oz3012220100110110101
    6w1n8v57flod61amqi552m4n5xmn6z649nk27p8p6885lpi78anpej90zpue82komk7qto4w02100010010110110
    61kmeo4cyku66avn0d5eomek679ngu6dwntu7yspft8f3prl8k3pnv9ahq3q8c4ovz80goef012961010010101110
    6bbmo84mql3r6kmn9x5ofmo36h0nqc6noo3c88kppd8ouq168ttpxh9k5qdd8lsp5n8a4oo202170101001001110
    6kxmxt4wald96u3njc5xtmxh6qdnzu6x1ocy8i1pz48yeqb293gq7d9ttqn88vepfg8jpoxu02060110100100110
    6uin7l55vln25zomp553fm395w0n5l62rniq7nup4t849pgo89apcx8zkpsp813oku7pco37012651110100100110
    605md04bkksj69hmyp5damcv65vnf76clnsc7xmpei8dzpqf8izpmq99aq2k8asoup7z1od202130110101010011
    69ummu4l8l2b6j3n8g5mtmmj6fanot6lwo1v86vpo08nbq008sgpwe9ixqcc8kkp4k88vomx02030010110101010
    6jnmwn4uylc26srni45wgmw76oznyf6vnobh8gopxm8x6q9n92eq639suqm18uhpe88iqowj012330110101101010
    6tgn6754ollk5ygmnl525m1q5upn4261fnh87mgp3g82wpfi881pby8yipry806ok77oho2j02110100101101101
    5z8mc84ahkrl688mxm5bwmbp64dndy6b1nr17w0pd48cfpp18hkplf981q1f89tots7y8oca0131b0100101011101
    694mm34khl1i6i8n7h5lumlf6e9nnk6kuo0k85tpmo8m9pyn8repv39hvqb48jlp3g880oly02190010010101101
    6ivmvq4u7lb46rxnh25vhmv16nunx76ueoa98fdpwg8vuq8k912q529rlql48tbpdf8hpovu02080101001001101
    6sjn5n53vll25xnmn251am125tpn3860bng87l9p2a81ope886upan8xcpqm7z2oix7ngo1c012861101001001011
    5yamb549nkqm67imwq5b8mas63pncz6aanpy7v7pc08bjpny8glpkd971q0d88sosq7x7ob702150110100100101
    682ml04jfl0g6h7n6g5ktmkg6d7nmm6jpnzl84kpln8kxpxm8q2pu29glqa48iep2j86wol202040110101010010
    6hsmuv4t4la96qvng85ufmu56munwa6tfo998eepvc8uuq7a900q3p9qhqjp8s6pc08gloug012451101101010100
    6rfn4952rljn5wjmln505lzn5sln1v5z8ney7k7p1480mpd585qp9k8w5ppj7xtoht7m6o0802120101101011010
    5x0ma148dkph665mvi59sm9i626nbo68pnon7tmpaq8a0pmo8f5pj295npz287dord7vro9u02010010101101101
    66nmjo4i0kz46ftn555jgmj36bunl76ieny383bpk68jqpw68oxpsn9fgq8p8h7p1185lojg012220100101011011
    6gdmt54rml8h6pbnef5swmse6lanul6ruo7m8crptt8t8q5x8yiq2j9p3qim8qvpaz8f9otd02100010010011011
    6q0n31518lib5uvmk84yfly65qtn0d5xgndf7ifozj7ywpbi844p7z8uppo27wiogf7kxnyv013071010010010111
    5vqm8m470kny64pmtv589m7s60nn9y679nmx7s8p9288npl38dtphl94cpxo865oq37uno8n02170101001001011
    65kmif4gvkxr6ehn3l5hxmhf6a4njg6gknwe81gpik8hxpuo8n7pr99duq7f8fqozw849oig02060101010100101
    6f6msa4qil7m6o5ndg5rkmr86jsnt86q8o638b6ps78rqq4b8x2q0w9npqh08pjp9e8dzorv012651011010100101
    6otn1n504lh05tumix4xdlwt5pomyw5w6nbu7h2oxz7xipa282sp6o8tepmu7v8of97jonxq02140011011010010
    5uim7h45tkmu63jmss572m6p5zcn8r65rnln7qkp7o86ypjn8c5pg692tpwd84qoov7tao7g02020101011011010
    648mh94fjkwn6d8n2j5grmge692nif6finv980eph98gspt88m0pps9coq608eloyi835oh2012330101010110110
    6e2mqu4pcl656mynbz5qdmps6innrv6p4o4u8a1pr18qiq358vrpzr9meqfy8oap8f8csoqy02110100100110111
    6non0q4yzlg15slmhw4w1lvq5obmxt5utnas7fsowx7w9p8x81ip5f8s4plj7tyody7ifnwh020180100100101111
    5tcm6b44pklq62fmrn55ym5i5y9n7j64rnkg7ppp6k866pim8bepf6920pvb83uonr7sco6a02190010010010111
    638mg34ekkvf6c7n1a5fnmf367unh36e7ntz7z2pg48fjpsa8kvpoz9bmq598dkoxr823oga02080011001001011
    6cymq14o8l5b6ltnb45p8mow6hgnqw6nwo3s88tppw8pdq208urpyp9ljqex8nhp7e8byopv012860110101001010
    6msmzl4xzleu5rkmgn4v0lug5namwi5tsn9g7eqovm7v8p7r80jp4f8r9pkp7t7od87hrnvs02150111010100101
    5smm5i43ukkr61fmqk54sm4b5wzn6b63cnj77o6p5b84mphd89wpdz90mpu982nomv7rbo5j02040011010101010
    62amfe4dmkuq6b8n0h5ekme566ong06d1nss7xvpeu8edpqx8jqpnk9ahq3u8chowf813of1012441010101101100
    6c1mou4ncl456kxn9w5o8mnk6gcnph6moo2b87jpoh8o1q0o8tfpxg9k7qdr8m6p6a8aqoou02120101010101110
    6lmmym4wwldx5qimfq4twlth5m1mvf5sen8a7d7ouc7tnp6e7yzp308pppj97rpobt7ganud02020100100101110
    5r6m4742ikjj606mpe53mm375vun54629nhw7n2p3w83hpfx88rpcj8zgpst81gole7q2o41012131100100101110
    611mdu4cbkt469vmyw5d7mcl65bnei6bnnrb7wepde8ctppi8i4pm898xq2k8azov77znodv02090110010010110
    6almno4lvl2x6jen8n5mpmmb6esno86l6o12862pn58mkpz98rypvw9ipqc58kop4o899on9012971101010010101
    6k5mx14vflcb5ozme34sclrs5kjmtq5qyn6m7bwosr7sep4x7xqp1l8ogphu7qeoad7exnsx02170110101001010
    5pum2p414ki05ypmns522m1i5u6n3f60gng97l9p2d81ppei872pb78xupri7zvok37oho2p02050110110100101
    5zfmci4apkrt68amxk5bmmb763pnd26a0npt7uupbu8bdpo08gupkr97pq1589rotq7ydoca012650101101010101
    697mlz4kdl166hvn6u5l5mkh6d8nmd6jmnz884hplf8l1pxo8qipuk9hfqb08jjp3n885om702140010101101010
    6j0mvw4u5lb25nlmcp4qulqd5ixmsa5pan567a5orb7qnp3g7w2p078mxpgl7p2o997dqnrx02030101001101101
    5opm1p3zxkgx5xfmml50om075srn215z4neu7jzp0x80ipd285xp9s8wrpq67ywoiw7nno1m012340101001011101
    5yombh49ykqq67fmwb5akm9t62hnbk68onob7tgpag89zpmp8fgpjl96eq0388kost7xbobk02110010100101101
    68cmlf4jnl0o6h5n6b5kbmjt6c8nlj6ieny9837pkd8jrpwk8papte9g8q9u8idp2h871ol4013181010100101011
    6hzmux4t9la75mtmbx4q4lpj5i6mrc5ogn4279aoq57psp2b7v8oz48m4pfk7o8o897cxnqw02190101010010101
    5nvm0p3z5kfz5wpmlq500lzd5s0n165y7ndv7ivozw7z9pc084mp8s8vipp87xpoi07mho0r02070101101001010
    5ximan48ukpw66dmvl59mm9661mnay67unnn7slp9m892plp8ehpig95epyw87korm7wboac012761011010101010
    67amk54ijkzc6g0n4z5j7mij6b8nkc6hjnx582epja8ixpvi8ocpsb9f8q8r8hcp1g861ok402150101011010101
    6h0mtw4s8l945lpmar4oxloc5gxmq75n7n31781op67ojp1c7tyoy38krpeg7muo727binpq02050010101011010
    5mhlzk3xskeu5vbmkk4ylly55qnmzy5wxnco7hroyq7ybpaw83sp7o8unpo37wrogq7lfnzd012441010010111010
    5wdm9647mkod652mtz589m7h606n9866dnlz7r5p8487ppke8d8phd949pxx86goqn7v5o9b02120101001011011
    662mj14h8ky56emn3p5hqmh769nniy6fvnvq80ophv8hapu58mvpr29dwq7l8g4p0a84toix02020010100101011
    6fomsm4qtl7p5k6m994nblmr5fbmoj5lmn1b76iong7n4ozp7snowl8jnpd57lvo5x7annom012231010100100111
    5lllyc3wrkdg5u3miz4x6lwe5p1my35v6nat7fwowx7wep9681vp638svpmn7v5ofi7k1nyb02090011010010011
    5v3m8746dknd63rmsv56sm685ykn7u64nnkg7pep6i85ypiq8bjpfo92mpw984xop27tqo7t012970111001010011
    64rmhn4fzkwt6ddn2b5gfmfo688nha6edntx7z5pg18fqpsc8lbppc9ceq5z8epoys83hohi02170011010101010
    6egmra4pnl6g5j2m7z4m5llg5e0mn55k4mzt74solv7l9oy37qrov08hspbl7k2o4f78wnn602060101011010101
    5jxlx03v7kc85snmhu4vtlvc5nqmx05tvn9m7elovk7v2p7p80kp4k8rlpl57twoe07isnwu012650100110110101
    5tvm6p453klu62hmrc55jm4p5xcn6c63gniz7o5p5184mpha8a5pe9918pux83lonu7sho6o02140010010110110
    63kmgi4eskvo6c5n155f5mej66yng66d1nsv7xtpez8edpr98jxpo59ayq4p8d8oxi821oga02030101001010111
    6d2mq44obl5a5hqm6u4kulk95cqmlx5ixmym73rokp7kdowz7pxotv8gxpaf7j6o3777ynlx012440101001001110
    5iylvr3u8kaz5romgk4urltz5mlmvl5son887dcoub7tup6l7zdp3k8qfpk67sqod17hknvt02100110100010110
    5smm5o43vkkv61bmqf54dm3t5w6n5f628ni17myp4383ipgc895pdd90bpu082oomv7rho5l013081110100100110
    62fmfb4dkkue6avmzv5dxmd965snew6bznrk7wspdp8dfpq18j3pn49a9q3u8cmowq81gofg02180110101010010
    6cemp64nil475gsm5n4jslj15blmkq5hrmxg72iojl7j1ovw7olosv8fpp9j7i2o2g76ynl902070110110101010
    5i0lv33t8ka75qkmfo4tjlt05lbmul5rgn787c8otb7stp5k7yfp2i8pjpj67rxoc37gunuy012760110101101010
    5rym4t436kjx60hmpb53dm2i5v1n3z611ngk7lrp2o82dpf2881pc68z9psx81oolw7qlo4r02150010101101101
    61omel4cwktp6a7mz45d4mcd64rndv6aqnqg7vepck8c0poy8hppm098wq2q8baovm805oee02050010010101110
    6b5mo74mcl3b5fom4s4ipli45ahmjo5gkmw871aoi97hvouj7niork8epp8a7h3o1775znk0012541010010011101
    5h0ltt3s7k8x5pkmee4sklrp5kamt75q9n5r7avorq7rap407wup118o0pht7qhoau7fhntr02120101000101101
    5qmm3m41ukir5z5mo6523m1f5tqn2x5zpnfg7kcp1g80updp86gpaq8xnprg804okg7p2o3a02010110100010101
    605md44bbks668kmxj5bhmar636nca699nov7u1pay8aopnb8gcpkd97iq1289wou07ytocu012121101100100101
    69vmmn4l2l1r6icn755l9mkf6cynlz6j0nym83ppkp8k8px18ptpu29gxqaq8jap3n886omg02090110101010010
""".split()

_DIGITS = "〇一二三四五六七八九"
_MONTH_NAMES = ("正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二")
_DAY_NAMES = tuple(
    [f"初{c}" for c in "一二三四五六七八九十"]
    + [f"十{c}" for c in "一二三四五六七八九"] + ["二十"]
    + [f"廿{c}" for c in "一二三四五六七八九"] + ["三十"]
)


class PaipanError(ValueError):
    """输入有误。`code` 给程序判断，`message` 给用户看。"""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


# ---- 历法 ----

@lru_cache(maxsize=None)
def _year(year: int):
    word = _CALENDAR[year - FIRST_YEAR]
    terms = tuple(
        _dt.datetime(year, i // 2 + 1, 1) + _dt.timedelta(minutes=int(word[i * 3:i * 3 + 3], 36) - 1440) for i in range(24)
    )
    new_year = _dt.date(year, int(word[72:74]), int(word[74:76]))
    leap = int(word[76], 16)
    months = []
    for i, big in enumerate(word[77:]):
        number = i + 1 if not leap or i < leap else i
        months.append((number, bool(leap) and i == leap, 29 + int(big)))
    return terms, new_year, leap, tuple(months)


def _integer(name: str, value) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise PaipanError("bad_request", f"{name}必须是整数")
    return value


def _clock(hour, minute) -> None:
    if not 0 <= _integer("时", hour) <= 23:
        raise PaipanError("invalid_date", "小时应在 0 到 23 之间")
    if not 0 <= _integer("分", minute) <= 59:
        raise PaipanError("invalid_date", "分钟应在 0 到 59 之间")


def leap_month(year: int) -> int:
    """该农历年闰几月，没有闰月返回 0。"""
    if not FIRST_YEAR <= _integer("年", year) <= LAST_YEAR:
        raise PaipanError("out_of_range", f"农历年份应在 {FIRST_YEAR} 到 {LAST_YEAR} 之间")
    return _year(year)[2]


def lunar_month_days(year: int, month: int, is_leap_month: bool = False) -> int:
    """该农历月有几天（29 或 30）。"""
    leap = leap_month(year)
    if not 1 <= _integer("月", month) <= 12:
        raise PaipanError("invalid_date", "农历月份应在 1 到 12 之间")
    if not isinstance(is_leap_month, bool):
        raise PaipanError("bad_request", "是否闰月必须是布尔值")
    if is_leap_month and month != leap:
        had = f"闰的是{_MONTH_NAMES[leap - 1]}月" if leap else "没有闰月"
        raise PaipanError("not_leap_month", f"{year}年{had}，没有闰{_MONTH_NAMES[month - 1]}月")
    return next(days for number, is_leap, days in _year(year)[3] if (number, is_leap) == (month, is_leap_month))


def lunar_to_solar(year: int, month: int, day: int, is_leap_month: bool = False) -> _dt.date:
    days = lunar_month_days(year, month, is_leap_month)
    if not 1 <= _integer("日", day) <= 30:
        raise PaipanError("invalid_date", "农历日期应在初一到三十之间")
    if day > days:
        name = ("闰" if is_leap_month else "") + _MONTH_NAMES[month - 1]
        raise PaipanError("invalid_date", f"{year}年{name}月是小月，没有三十")
    _, date, _, months = _year(year)
    for number, is_leap, length in months:
        if (number, is_leap) == (month, is_leap_month):
            break
        date += _dt.timedelta(length)
    date += _dt.timedelta(day - 1)
    if date > _LAST_SOLAR:
        raise PaipanError("out_of_range", f"超出支持范围，最晚到公历 {_LAST_SOLAR}")
    return date


def solar_to_lunar(date: _dt.date) -> dict:
    if not _year(FIRST_YEAR)[1] <= date <= _LAST_SOLAR:
        raise PaipanError("out_of_range", f"日期应在 {_year(FIRST_YEAR)[1]} 到 {_LAST_SOLAR} 之间")
    year = date.year if date >= _year(date.year)[1] else date.year - 1
    _, start, _, months = _year(year)
    left = (date - start).days
    for number, is_leap, length in months:
        if left < length:
            break
        left -= length
    digits = "".join(_DIGITS[int(c)] for c in str(year))
    return {
        "year": year, "month": number, "day": left + 1, "is_leap_month": is_leap,
        "text": f"{digits}年{'闰' if is_leap else ''}{_MONTH_NAMES[number - 1]}月{_DAY_NAMES[left]}",
        "zodiac": ZODIAC[(year - 4) % 12],
    }


def _pillars(date: _dt.date, hour: int, minute: int):
    # A term counts from the minute it begins, so the day it falls on has two terms.
    index = bisect_right(_year(date.year)[0], _dt.datetime(date.year, date.month, date.day, hour, minute)) - 1
    jieqi = TERMS[index]  # -1, before 小寒, wraps to last year's 冬至
    year = date.year if index >= 2 else date.year - 1
    month = (index // 2 - 1) % 12  # 0 is 寅月, which 立春 opens
    year_stem = (year - 4) % 10
    day = (date.toordinal() + 14) % 60  # 23:00 is 子时 but does not start a new day here
    hour_branch = (hour + 1) // 2 % 12
    return (
        GANZHI[(year - 4) % 60],
        STEMS[(year_stem * 2 + 2 + month) % 10] + BRANCHES[(month + 2) % 12],
        GANZHI[day],
        STEMS[(day % 10 * 2 + hour_branch) % 10] + BRANCHES[hour_branch],
    ), jieqi


# ---- 布盘 ----

def _lodged(palace: int) -> int:
    return KUN if palace == CENTRE else palace


@lru_cache(maxsize=1080)
def _board(yang: bool, ju: int, hour_index: int) -> dict:
    step = 1 if yang else -1
    earth = [""] * 9
    for i, item in enumerate(YIQI):
        earth[(ju - 1 + step * i) % 9] = item
    plates = [(item,) for item in earth]
    plates[KUN] = (earth[KUN], earth[CENTRE])

    xun, elapsed = divmod(hour_index, 10)
    lead = earth.index(YIQI[xun])
    stem = STEMS[hour_index % 10]
    target = lead if stem == "甲" else next(i for i, item in enumerate(earth) if item[-1] == stem)

    source_at, target_at = RING_AT[_lodged(lead)], RING_AT[_lodged(target)]
    # 值使 counts from the real palace of 旬首, the centre included; only its landing is lodged in 坤二.
    door_palace = _lodged((lead + step * elapsed) % 9)
    door_at = RING_AT[door_palace]

    cells = [
        {"number": i + 1, "palace": name, "row": GRID[i][0], "col": GRID[i][1], "god": "", "door": "",
         "is_zhishi": i == door_palace, "star": "", "earth": plates[i] if i == KUN else (earth[i],), "heaven": ()}
        for i, name in enumerate(PALACES)
    ]
    for i in range(8):
        cell = cells[RING[(target_at + i) % 8]]
        cell["god"] = GODS[i if yang else -i % 8]
        cell["heaven"] = plates[RING[(source_at + i) % 8]]
        cells[RING[(door_at + i) % 8]]["door"] = DOORS[(source_at + i) % 8]
    for i in range(9):
        cells[(target + i) % 9]["star"] = STARS[(lead + i) % 9]
    return {
        "xunshou": YIQI[xun],
        "zhifu": {"star": STARS[lead], "palace": PALACES[target]},
        "zhishi": {"door": DOORS[source_at], "palace": PALACES[door_palace]},
        "palaces": cells,
    }


def _chart(pillars, jieqi: str, year_note: str, solar, lunar) -> dict:
    yuan = GANZHI.index(pillars[2]) // 5 % 3
    yang = not TERMS.index("夏至") <= TERMS.index(jieqi) <= TERMS.index("大雪")
    dun = "阳遁" if yang else "阴遁"
    ju = int(JU[jieqi][yuan])
    board = _board(yang, ju, GANZHI.index(pillars[3]))
    year, month, day, hour = pillars
    return {
        "board_key": f"{dun}{ju}局-{hour}",
        "header": f"{year}年{year_note} {month}月 {day}日 {hour}时 {jieqi} {dun} {YUAN[yuan]}日",
        "pillars": {"year": year, "month": month, "day": day, "hour": hour},
        "jieqi": jieqi, "dun": dun, "yuan": YUAN[yuan],
        "ju": {"number": ju, "palace": PALACES[ju - 1]},
        "xunshou": board["xunshou"],
        "zhifu": dict(board["zhifu"]),
        "zhishi": dict(board["zhishi"]),
        "solar": solar,
        "lunar": lunar,
        # The board is cached, so callers get their own copies.
        "palaces": [{**cell, "earth": list(cell["earth"]), "heaven": list(cell["heaven"])} for cell in board["palaces"]],
    }


def _chart_for_date(date: _dt.date, hour: int, minute: int) -> dict:
    pillars, jieqi = _pillars(date, hour, minute)
    lunar = solar_to_lunar(date)
    leap_year = date.year % 4 == 0 and (date.year % 100 != 0 or date.year % 400 == 0)
    note = f"(属{lunar['zodiac']},{'闰年' if leap_year else '平年'})"
    solar = {"year": date.year, "month": date.month, "day": date.day, "hour": hour, "minute": minute}
    return _chart(pillars, jieqi, note, solar, lunar)


# ---- 对外接口 ----

def paipan_solar(year: int, month: int, day: int, hour: int = 0, minute: int = 0) -> dict:
    """公历排盘，1900-02-01 至 2100-12-31。"""
    for name, value in (("年", year), ("月", month), ("日", day)):
        _integer(name, value)
    if not FIRST_YEAR <= year <= LAST_YEAR:
        raise PaipanError("out_of_range", f"公历日期应在 {_FIRST_SOLAR} 到 {_LAST_SOLAR} 之间")
    if not 1 <= month <= 12:
        raise PaipanError("invalid_date", "公历月份应在 1 到 12 之间")
    try:
        date = _dt.date(year, month, day)
    except (ValueError, OverflowError):
        raise PaipanError("invalid_date", f"{year}年{month}月没有{day}日") from None
    _clock(hour, minute)
    if date < _FIRST_SOLAR:
        raise PaipanError("out_of_range", f"公历日期应在 {_FIRST_SOLAR} 到 {_LAST_SOLAR} 之间")
    return _chart_for_date(date, hour, minute)


def paipan_lunar(year: int, month: int, day: int, hour: int = 0, minute: int = 0, is_leap_month: bool = False) -> dict:
    """农历排盘。闰月传 is_leap_month=True，月份写它所闰的那个月。"""
    date = lunar_to_solar(year, month, day, is_leap_month)
    _clock(hour, minute)
    return _chart_for_date(date, hour, minute)


def paipan_ganzhi(year: str, month: str, day: str, hour: str, jieqi: str) -> dict:
    """四柱加节气直接排盘。与原程序一样，不检查四柱之间是否自洽。"""
    for name, value in (("年", year), ("月", month), ("日", day), ("时", hour)):
        if value not in GANZHI:
            raise PaipanError("invalid_ganzhi", f"{name}柱“{value}”不在六十甲子里")
    if jieqi not in TERMS:
        raise PaipanError("invalid_jieqi", f"“{jieqi}”不是二十四节气")
    return _chart((year, month, day, hour), jieqi, "", None, None)


def paipan_now(now: _dt.datetime | None = None) -> dict:
    """按当前的北京时间排盘，与本机时区无关。传入的 now 带时区时先换算，不带时区按北京时间。"""
    now = now or _dt.datetime.now(_dt.timezone.utc)
    if now.tzinfo:
        now = now.astimezone(_dt.timezone(_dt.timedelta(hours=8)))
    return paipan_solar(now.year, now.month, now.day, now.hour, now.minute)


def format_text(chart: dict) -> str:
    """终端里看的九宫盘。"""
    def width(text):
        return sum(1 if ord(c) < 0x2E80 else 2 for c in text)

    rows = [[None] * 3 for _ in range(3)]
    for cell in chart["palaces"]:
        door = cell["door"] + ("(使)" if cell["is_zhishi"] else "")
        heaven, earth = "/".join(cell["heaven"]), "/".join(cell["earth"])
        rows[cell["row"]][cell["col"]] = (
            f"{cell['god']} {cell['star']}".strip(),
            f"{heaven} + {earth}" if heaven else earth,
            f"{door} {cell['palace']}".strip(),
        )
    size = 1 + max(width(line) for row in rows for cell in row for line in cell)
    rule = "+" + ("-" * (size + 1) + "+") * 3
    lines = [chart["header"]]
    if chart["lunar"]:
        lines.append(f"农历 {chart['lunar']['text']}")
    lines.append(
        f"{chart['dun']}{chart['ju']['number']}局（{chart['ju']['palace']}） 旬首 {chart['xunshou']}"
        f" 值符 {chart['zhifu']['star']} 值使 {chart['zhishi']['door']}门"
    )
    for row in rows:
        lines.append(rule)
        for i in range(3):
            lines.append("|" + "|".join(" " + cell[i] + " " * (size - width(cell[i])) for cell in row) + "|")
    return "\n".join(lines + [rule])


# ---- HTTP ----

_DATE = {"year": int, "month": int, "day": int, "hour": int, "minute": int}
_ROUTES = {  # name: (function, accepted fields, how many of the first ones are required)
    "solar": (paipan_solar, _DATE, 3),
    "lunar": (paipan_lunar, {**_DATE, "is_leap_month": bool}, 3),
    "ganzhi": (paipan_ganzhi, {"year": str, "month": str, "day": str, "hour": str, "jieqi": str}, 5),
    "now": (paipan_now, {}, 0),
}
_PREFIX = "/api/paipan/"
_MAX_BODY = 16 * 1024


def _from_query(name: str, kind, text: str):
    if kind is int:
        try:
            return int(text)
        except ValueError:
            raise PaipanError("bad_request", f"{name} 必须是整数") from None
    if kind is bool:
        if text.lower() not in ("true", "false", "1", "0"):
            raise PaipanError("bad_request", f"{name} 必须是 true 或 false")
        return text.lower() in ("true", "1")
    return text


def _arguments(method: str, query: dict, body: bytes, fields: dict, required: int) -> dict:
    if method == "GET":
        values = {name: _from_query(name, fields[name], text) if name in fields else text for name, text in query.items()}
    else:
        try:
            values = json.loads(body or b"{}")
        except (ValueError, RecursionError):
            raise PaipanError("bad_request", "请求体不是合法的 JSON") from None
        if not isinstance(values, dict):
            raise PaipanError("bad_request", "请求体必须是 JSON 对象")
    unknown = [name for name in values if name not in fields]
    if unknown:
        raise PaipanError("bad_request", "不认识的参数：" + "、".join(unknown))
    missing = [name for name in list(fields)[:required] if name not in values]
    if missing:
        raise PaipanError("bad_request", "缺少参数：" + "、".join(missing))
    return values


def handle_request(method: str, target: str, body: bytes = b"") -> tuple[int, dict]:
    """处理一次请求，返回 (状态码, JSON 对象)。想接进别的 Web 框架时直接调用它。"""
    url = urlsplit(target)
    query = dict(parse_qsl(url.query, keep_blank_values=True))
    try:
        if method == "GET" and url.path == "/health":
            return 200, {"ok": True, "version": __version__}
        if method == "GET" and url.path == "/api/calendar/leap-month":
            year = _from_query("year", int, query.get("year", ""))
            return 200, {"year": year, "leap_month": leap_month(year)}
        route = _ROUTES.get(url.path[len(_PREFIX):]) if url.path.startswith(_PREFIX) else None
        if route is None:
            return 404, {"error": {"code": "not_found", "message": "没有这个接口"}}
        call, fields, required = route
        return 200, call(**_arguments(method, query, body, fields, required))
    except PaipanError as error:
        return 400, {"error": {"code": error.code, "message": error.message}}


def make_server(host: str = "127.0.0.1", port: int = 8765):
    """创建 HTTP 服务但不启动。"""
    # Imported here because it takes most of the load time, which the desktop client would pay at every start.
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    class Handler(BaseHTTPRequestHandler):
        server_version = f"qmdj-paipan/{__version__}"
        protocol_version = "HTTP/1.1"
        timeout = 30

        def _reply(self, status: int, payload: dict) -> None:
            # A message can quote half a surrogate pair from the request, which UTF-8 cannot hold.
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8", "replace")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            self._reply(*handle_request("GET", self.path))

        def do_POST(self) -> None:
            length = self.headers.get("Content-Length", "")
            if not length.isdecimal() or int(length) > _MAX_BODY:
                self.close_connection = True  # the unread body would be taken for the next request
                self._reply(400, {"error": {"code": "bad_request", "message": "请求体缺少长度或超过 16 KB"}})
                return
            self._reply(*handle_request("POST", self.path, self.rfile.read(int(length))))

        def log_message(self, format: str, *args) -> None:
            pass  # request lines carry birth dates

    return ThreadingHTTPServer((host, port), Handler)


def serve(host: str = "127.0.0.1", port: int = 8765) -> None:
    with make_server(host, port) as server:
        print(f"排盘接口已启动：http://{host}:{server.server_address[1]}（Ctrl+C 停止）", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


def main(argv: list[str] | None = None) -> int:
    import argparse

    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="奇门遁甲排盘")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, text in (("solar", "公历"), ("lunar", "农历")):
        command = sub.add_parser(name, help=f"{text}排盘")
        for field in ("year", "month", "day"):
            command.add_argument(field, type=int)
        command.add_argument("hour", type=int, nargs="?", default=0)
        command.add_argument("minute", type=int, nargs="?", default=0)
        if name == "lunar":
            command.add_argument("--leap", action="store_true", help="闰月")
    command = sub.add_parser("ganzhi", help="四柱加节气排盘")
    for field in ("year", "month", "day", "hour", "jieqi"):
        command.add_argument(field)
    sub.add_parser("now", help="当前时间排盘")
    for command in list(sub.choices.values()):
        command.add_argument("--json", action="store_true", help="输出 JSON")
    command = sub.add_parser("serve", help="启动 HTTP 接口")
    command.add_argument("--host", default="127.0.0.1")
    command.add_argument("--port", type=int, default=8765)
    args = parser.parse_args(argv)
    try:
        if args.command == "serve":
            serve(args.host, args.port)
            return 0
        if args.command == "solar":
            chart = paipan_solar(args.year, args.month, args.day, args.hour, args.minute)
        elif args.command == "lunar":
            chart = paipan_lunar(args.year, args.month, args.day, args.hour, args.minute, args.leap)
        elif args.command == "ganzhi":
            chart = paipan_ganzhi(args.year, args.month, args.day, args.hour, args.jieqi)
        else:
            chart = paipan_now()
    except PaipanError as error:
        print(error.message, file=sys.stderr)
        return 2
    print(json.dumps(chart, ensure_ascii=False, indent=2) if args.json else format_text(chart))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
