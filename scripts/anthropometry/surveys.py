"""Read the public survey files that fit.py turns into tables.

Files, all in one folder (see docs/anthropometry.md for their terms):
  ANSUR_II_FEMALE_Public.csv, ANSUR_II_MALE_Public.csv   tools.openlab.psu.edu/publicData
  exam.sas, exam.dat                                     NHANES III, wwwn.cdc.gov/nchs/data/nhanes3/1a
  P_BMX.xpt, P_DEMO.xpt                                  NHANES 2017 to March 2020
  BMX_L.xpt, DEMO_L.xpt                                  NHANES 2021 to 2023
  MSX, DEMO, BMX and MSX_B, DEMO_B, BMX_B (.xpt)         NHANES 1999 to 2002
  NCD_RisC_Nature_2026_BMI_{female,male}_age_specific_country.csv   ncdrisc.org
  height_women.csv, height_men.csv                       NCD-RisC eLife 2016, as served by ourworldindata.org
  wpp.csv.gz                                             UN World Population Prospects 2024, population by age and sex
  WPP2024_Fertility_by_Age5.csv.gz                       the same, births by age of the mother
  adult22csv.zip, adult23csv.zip, adult24csv.zip         NHIS sample adults, ftp.cdc.gov/pub/Health_Statistics/NCHS/Datasets/NHIS
"""
import csv, glob, gzip, io, os, re, struct, zipfile
import numpy as np

SEXES = ('female', 'male')


class Surveys:
    def __init__(self, folder):
        self.folder = folder

    def path(self, name):
        found = glob.glob(os.path.join(self.folder, '**', name), recursive=True)
        if not found:
            raise SystemExit('Missing ' + name + ' in ' + self.folder)
        return found[0]

    def ansur(self, sex):
        """Millimetres and tenths of a kilogram, one array per measurement."""
        with open(self.path('ANSUR_II_' + sex.upper() + '_Public.csv'), encoding='latin-1') as f:
            rows = list(csv.DictReader(f))
        out = {}
        for key in rows[0]:
            try:
                out[key.lower()] = np.array([float(r[key]) for r in rows])
            except ValueError:
                out[key.lower()] = np.array([r[key] for r in rows])
        out['white'] = out['dodrace'] == 1
        return out

    def nhanes3(self, extra={}):
        layout = open(self.path('exam.sas'), encoding='latin-1').read()
        columns = {m[0]: (int(m[1]) - 1, int(m[2] or m[1])) for m in
                   re.findall(r'^\s+([A-Z][A-Z0-9]+)\s+(\d+)(?:-(\d+))?\s*$', layout, re.M)}
        names = {'sex': 'HSSEX', 'age': 'HSAGEIR', 'group': 'DMARETHN', 'w': 'WTPFEX6', 'stature': 'BMPHT', 'weight': 'BMPWT',
                 'sittingHeight': 'BMPSITHT', 'biacromialBreadth': 'BMPBIAC', 'shoulderElbowLength': 'BMPARML',
                 'waistCircumference': 'BMPWAIST', 'hipCircumference': 'BMPBUTTO', **extra}
        out = {k: [] for k in names}
        with open(self.path('exam.dat'), encoding='latin-1') as f:
            for line in f:
                for k, c in names.items():
                    a, b = columns[c]
                    text = line[a:b].strip()
                    # Runs of eights mark a blank measurement.
                    out[k].append(float(text) if text and set(text.replace('.', '')) != {'8'} else np.nan)
        out = {k: np.array(v) for k, v in out.items()}
        out['sex'] = np.where(out['sex'] == 1, 'male', 'female')
        return out

    def nhanes(self):
        """The two most recent releases, with their examination weights."""
        parts = []
        for body, people, weight in (('P_BMX.xpt', 'P_DEMO.xpt', 'WTMECPRP'), ('BMX_L.xpt', 'DEMO_L.xpt', 'WTMEC2YR')):
            b, d = xport(self.path(body)), xport(self.path(people))
            row = {int(s): i for i, s in enumerate(d['SEQN'])}
            m = np.array([row[int(s)] for s in b['SEQN']])
            parts.append({'sex': np.where(d['RIAGENDR'][m] == 1, 'male', 'female'), 'age': d['RIDAGEYR'][m], 'w': d[weight][m] / np.nansum(d[weight]),
                          'pregnant': d['RIDEXPRG'][m] == 1, 'white': d['RIDRETH3'][m] == 3, 'year': np.full(len(m), 2019. if body[0] == 'P' else 2022.5),
                          'stature': b['BMXHT'], 'weight': b['BMXWT'], 'waistCircumference': b['BMXWAIST'],
                          'hipCircumference': b['BMXHIP'], 'upperArmLength': b['BMXARML']})
        return {k: np.concatenate([p[k] for p in parts]) for k in parts[0]}

    def walkers(self):
        """Usual walking speed (m/s, over 20 feet) and knee extension torque per kg (N m, 60 degrees/s) from 50 years up."""
        parts = []
        for half in ('', '_B'):
            m, d, b = (xport(self.path(name + half + '.xpt')) for name in ('MSX', 'DEMO', 'BMX'))
            rows = [{int(s): i for i, s in enumerate(t['SEQN'])} for t in (d, b)]
            people, body = (np.array([row[int(s)] for s in m['SEQN']]) for row in rows)
            parts.append({'sex': np.where(d['RIAGENDR'][people] == 1, 'male', 'female'), 'age': d['RIDAGEYR'][people],
                          'w': d['WTMEC4YR'][people], 'white': d['RIDRETH1'][people] == 3,
                          'stature': b['BMXHT'][body] / 100, 'bmi': b['BMXWT'][body] / (b['BMXHT'][body] / 100) ** 2,
                          'speed': 20 * .3048 / m['MSXWTIME' if 'MSXWTIME' in m else 'MSXW20TM'],
                          'aid': m['MSAWDEV'] > 1,
                          'strength': m['MSDPF'] * m['MSXARML'] / 100 / b['BMXWT'][body]})
        return {k: np.concatenate([p[k] for p in parts]) for k in parts[0]}

    def bmi_bands(self, year='2024'):
        """{ (iso, sex): [ [middle age, share below 18.5, 20, 25, 30, 35, 40] ] }"""
        out, names = {}, {}
        for sex in SEXES:
            with open(self.path('NCD_RisC_Nature_2026_BMI_' + sex + '_age_specific_country.csv'), encoding='utf-8-sig') as f:
                rows = csv.reader(f)
                head = next(rows)
                at = [next(i for i, h in enumerate(head) if h.startswith('Prevalence of BMI' + t) and 'interval' not in h)
                      for t in ('<18.5', ' 18.5', ' 20', ' 25', ' 30', ' 35')]
                for r in rows:
                    if r[0] != year:
                        continue
                    a = re.findall(r'\d+', r[4])
                    age = 88. if 'plus' in r[4] else (int(a[0]) + int(a[1]) + 1) / 2
                    out.setdefault((r[3], sex), []).append([age, *np.cumsum([float(r[i]) for i in at])])
                    names[r[3]] = r[2]
        return {k: np.array(v) for k, v in out.items()}, names

    def cohort_stature(self):
        """{ (iso, sex): {birth year: mean stature in cm at age 18} }"""
        out = {}
        for sex, file in (('female', 'height_women.csv'), ('male', 'height_men.csv')):
            with open(self.path(file)) as f:
                rows = csv.reader(f)
                next(rows)
                for _, iso, year, value, *_ in rows:
                    if len(iso) == 3:
                        out.setdefault((iso, sex), {})[int(year)] = float(value)
        return out

    def people(self, year='2024'):
        """{ iso: { sex: thousands of people per five-year group from 0 } }"""
        out = {}
        with gzip.open(self.path('wpp.csv.gz'), 'rt', encoding='utf-8-sig') as f:
            for r in csv.DictReader(f):
                if r['Time'] == year and r['ISO3_code']:
                    entry = out.setdefault(r['ISO3_code'], {'female': {}, 'male': {}})
                    entry['female'][int(r['AgeGrpStart'])] = float(r['PopFemale'])
                    entry['male'][int(r['AgeGrpStart'])] = float(r['PopMale'])
        return out

    def births(self, years=('2022', '2023', '2024')):
        """{ iso: { first age of a five-year group: births per woman and year } }"""
        out = {}
        with gzip.open(self.path('WPP2024_Fertility_by_Age5.csv.gz'), 'rt', encoding='utf-8-sig') as f:
            for r in csv.DictReader(f):
                if r['Time'] in years and r['ISO3_code'] and r['Variant'] == 'Medium':
                    entry = out.setdefault(r['ISO3_code'], {})
                    a = int(r['AgeGrpStart'])
                    entry[a] = entry.get(a, 0) + float(r['ASFR']) / 1000 / len(years)
        return out

    def aids(self):
        """Adults of the United States who use a wheelchair or scooter, or else a cane or walker."""
        rows = []
        for year in ('22', '23', '24'):
            with zipfile.ZipFile(self.path('adult' + year + 'csv.zip')) as z, z.open('adult' + year + '.csv') as f:
                for r in csv.DictReader(io.TextIOWrapper(f, 'utf-8-sig')):
                    age, sex = int(r['AGEP_A']), r['SEX_A']
                    if age <= 85 and sex in '12' and r['EQUIP_A'] in '12':
                        chair = r['WCHAIR_A'] == '1'
                        # Everybody of 85 and over is recorded as 85.
                        rows.append((sex == '2', 89 if age == 85 else age + .5, float(r['WTFA_A']), chair, r['CANEWLKR_A'] == '1' and not chair))
        return dict(zip(('female', 'age', 'w', 'chair', 'walking'), np.array(rows, float).T))


def xport(path):
    """A SAS transport file as a dict of float arrays."""
    data = open(path, 'rb').read()
    start = data.find(b'HEADER RECORD*******NAMESTR')
    count, p = int(data[start + 54:start + 58]), start + 80
    fields = []
    for k in range(count):
        r = data[p + 140 * k:p + 140 * (k + 1)]
        fields.append((r[8:16].decode().strip(), struct.unpack('>h', r[4:6])[0], struct.unpack('>i', r[84:88])[0]))
    body = data[data.find(b'HEADER RECORD*******OBS') + 80:]
    width = sum(f[1] for f in fields)
    rows = len(body) // width
    table = np.frombuffer(body[:rows * width], np.uint8).reshape(rows, width)
    out = {}
    for name, size, offset in fields:
        raw = np.concatenate([table[:, offset:offset + size], np.zeros((rows, 8 - size), np.uint8)], 1)
        v = np.frombuffer(raw.tobytes(), '>u8').astype(np.uint64)
        fraction = (v & np.uint64((1 << 56) - 1)).astype(float) / 2 ** 56
        exponent = ((v >> np.uint64(56)) & np.uint64(0x7f)).astype(float) - 64
        value = np.where(v >> np.uint64(63), -1., 1.) * fraction * 16. ** exponent
        value[(fraction == 0) & (v != 0)] = np.nan
        out[name] = value
    keep = ~np.isnan(out['SEQN']) & (out['SEQN'] > 0)
    return {k: v[keep] for k, v in out.items()}
