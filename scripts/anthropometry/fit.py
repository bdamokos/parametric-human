"""Fit the population tables of src/population from public surveys.

  python scripts/anthropometry/fit.py <folder with the survey files> [--check]

Needs numpy. Writes structure-data.mjs, walker-data.mjs, aid-data.mjs,
region-data.mjs and country-data.mjs in src/population. --check prints the comparisons quoted in docs/anthropometry.md
and writes nothing. No record of a survey participant ends up in the tables.
"""
import json, os, sys
from statistics import NormalDist
import numpy as np
from surveys import SEXES, Surveys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'src', 'population')
inv = NormalDist().inv_cdf

# Our name, the ANSUR II column, and the power that makes the measure normal
# and linear in the others. Zero is the logarithm.
BMI_POWER = -.5
ANCHORS = [('stature', 'stature', 1), ('bmi', None, BMI_POWER), ('sittingHeight', 'sittingheight', 1),
           ('biacromialBreadth', 'biacromialbreadth', 1), ('shoulderElbowLength', 'shoulderelbowlength', 1),
           ('waistCircumference', 'waistcircumference', 0), ('hipCircumference', 'buttockcircumference', -.5)]
OTHERS = [('acromialHeight', 'acromialheight', 1), ('trochanterionHeight', 'trochanterionheight', 1), ('crotchHeight', 'crotchheight', 1),
          ('wristHeight', 'wristheight', 1), ('span', 'span', 1), ('thumbTipReach', 'thumbtipreach', 1),
          ('overheadReachSitting', 'overheadfingertipreachsitting', 1), ('eyeHeightSitting', 'eyeheightsitting', 1),
          ('elbowRestHeight', 'elbowrestheight', 1), ('thighClearance', 'thighclearance', 0), ('kneeHeightSitting', 'kneeheightsitting', 1),
          ('poplitealHeight', 'poplitealheight', 1), ('buttockKneeLength', 'buttockkneelength', 1),
          ('buttockPoplitealLength', 'buttockpopliteallength', 1), ('hipBreadthSitting', 'hipbreadthsitting', -.5),
          ('hipBreadth', 'hipbreadth', -.5), ('bideltoidBreadth', 'bideltoidbreadth', 0), ('elbowToElbowBreadth', 'forearmforearmbreadth', 0),
          ('forearmHandLength', 'forearmhandlength', 1), ('handLength', 'handlength', 1), ('handBreadth', 'handbreadth', 1),
          ('footLength', 'footlength', 1), ('footBreadth', 'footbreadthhorizontal', 1), ('chestCircumference', 'chestcircumference', 0),
          ('chestDepth', 'chestdepth', 0), ('waistBreadth', 'waistbreadth', 0), ('waistDepth', 'waistdepth', 0),
          ('abdominalDepthSitting', 'abdominalextensiondepthsitting', 0), ('neckCircumference', 'neckcircumference', 0),
          ('upperArmCircumference', 'bicepscircumferenceflexed', 0), ('thighCircumference', 'thighcircumference', -.5),
          ('calfCircumference', 'calfcircumference', 0), ('headCircumference', 'headcircumference', 1),
          ('headLength', 'headlength', 1), ('headBreadth', 'headbreadth', 1)]
POWER = {n: p for n, _, p in ANCHORS + OTHERS}
TERMS = 'Data: NCD-RisC (CC BY 4.0) and UN WPP 2024 (CC BY 3.0 IGO), see LICENSE-ASSETS.md.\n// '
AGES = np.array([20., 30, 40, 50, 60, 70, 80, 90])


def forward(v, power):
    return np.log(v) if power == 0 else v if power == 1 else -v ** power


def solve(X, Y, w=None):
    s = np.ones(len(X)) if w is None else np.sqrt(w / w.mean())
    b = np.linalg.lstsq(X * s[:, None], Y * s[:, None], rcond=None)[0]
    r = Y - X @ b
    w = s ** 2
    return b, (r * w[:, None]).T @ r / w.sum()


def age_terms(age):
    a = (np.clip(age, 20, 90) - 45) / 25
    return np.c_[a, a * a]


def ansur_table(survey, sex, white):
    a = survey.ansur(sex)
    keep = a['white'] if white else np.ones(len(a['white']), bool)
    data = {n: a[c][keep] / 1000 for n, c, _ in ANCHORS + OTHERS if c}
    data['bmi'] = a['weightkg'][keep] / 10 / data['stature'] ** 2
    return {n: forward(v, POWER[n]) for n, v in data.items()}


def civil_table(raw, sex, names, white, ages=(20, 91)):
    k = (raw['sex'] == sex) & (raw['age'] >= ages[0]) & (raw['age'] < ages[1]) & (raw['w'] > 0)
    if 'pregnant' in raw:
        k &= ~raw['pregnant']
    if white:
        k &= raw['white'] if 'white' in raw else raw['group'] == 1
    out = {n: raw[n] / 100 for n in names if n not in ('bmi', 'weight')}
    out['bmi'] = raw['weight'] / out['stature'] ** 2
    for v in out.values():
        k &= ~np.isnan(v)
    # Recording errors: a body index or limb no adult has.
    k &= (out['bmi'] > 13) & (out['bmi'] < 80)
    age = np.where(raw['age'] >= 80, 85., raw['age']) if 'pregnant' in raw else raw['age']
    return {n: forward(v[k], POWER[n]) for n, v in out.items()}, age[k], raw['w'][k]


def structure(survey, sex, white, raw3, raw):
    """Everything but stature and body mass index, given both and the age."""
    first = [n for n, _, _ in ANCHORS]
    army = ansur_table(survey, sex, white)
    # Civilians: sitting height, shoulders and upper arm in NHANES III, waist
    # and hips in the current survey, as differences from an army figure of the
    # same stature and body mass index, so both use the army's landmarks.
    rows, cov = [], None
    X = np.c_[np.ones(len(army['bmi'])), army['stature'], army['bmi']]
    trunk = ['sittingHeight', 'biacromialBreadth', 'shoulderElbowLength']
    girth = ['waistCircumference', 'hipCircumference']
    coefficients = {}
    for names, source in ((girth, raw), (trunk, raw3)):
        t, age, w = civil_table(source, sex, ['stature', 'bmi', *girth, *(trunk if names is trunk else [])], white)
        base = [np.ones(len(age)), t['stature'], t['bmi']] + ([t[g] for g in girth] if names is trunk else [])
        Z = np.c_[np.column_stack(base), age_terms(age)]
        b, r = solve(Z, np.column_stack([t[n] for n in names]), w)
        # Move the intercept so that young adults of ordinary build agree with the army's measurers.
        young = (age < 46) & (t['bmi'] > forward(19., BMI_POWER)) & (t['bmi'] < forward(33., BMI_POWER))
        A = np.c_[X, np.column_stack([army[g] for g in girth])] if names is trunk else X
        m, _ = solve(A, np.column_stack([army[n] for n in names]))
        gap = np.column_stack([t[n] for n in names])[young] - Z[young][:, :A.shape[1]] @ m
        b[0] -= np.average(gap, axis=0, weights=w[young])
        coefficients[names[0]] = (b, r)
    # Everything else follows from the anchors as it does in the army.
    A = np.column_stack([np.ones(len(X)), *[army[n] for n in first]])
    B, R = solve(A, np.column_stack([army[n] for n, _, _ in OTHERS]))

    # Compose y = c + S * [stature, bmi] + G * age terms + noise.
    k, m = len(first), len(OTHERS)
    names = first + [n for n, _, _ in OTHERS]
    slope, trend, const, noise = np.zeros((k + m, 2)), np.zeros((k + m, 2)), np.zeros(k + m), np.zeros((k + m, k + m))
    slope[0, 0] = slope[1, 1] = 1
    b, r = coefficients['waistCircumference']
    const[5:7], slope[5:7], trend[5:7], noise[5:7, 5:7] = b[0], b[1:3].T, b[3:5].T, r
    b, r = coefficients['sittingHeight']
    C = b[3:5].T
    const[2:5] = b[0] + C @ const[5:7]
    slope[2:5] = b[1:3].T + C @ slope[5:7]
    trend[2:5] = b[5:7].T + C @ trend[5:7]
    noise[2:5, 5:7] = C @ noise[5:7, 5:7]
    noise[5:7, 2:5] = noise[2:5, 5:7].T
    noise[2:5, 2:5] = r + C @ noise[5:7, 5:7] @ C.T
    D = B[1:].T
    const[k:] = B[0] + D @ const[:k]
    slope[k:], trend[k:] = D @ slope[:k], D @ trend[:k]
    noise[k:, :k] = D @ noise[:k, :k]
    noise[:k, k:] = noise[k:, :k].T
    noise[k:, k:] = R + D @ noise[:k, :k] @ D.T
    return names, const, slope, trend, noise


def bmi_curve(bands):
    """Mean and deviation of the transformed index at AGES from shares below six limits."""
    limits = forward(np.array([18.5, 20, 25, 30, 35, 40]), BMI_POWER)
    ages, means, sds = [], [], []
    for age, *shares in bands:
        p = np.clip(shares, 1e-5, 1 - 1e-5)
        w = np.sqrt(p * (1 - p))
        b = np.linalg.lstsq(np.c_[np.ones(6), [inv(x) for x in p]] * w[:, None], limits * w, rcond=None)[0]
        ages.append(age), means.append(b[0]), sds.append(b[1])
    return np.interp(AGES, ages, means), np.interp(AGES, ages, sds)


# Height lost since the age of 30, in metres, as a share of ((age - 30) / 50)^2.
SHRINK = {'female': .055, 'male': .040}
SPREAD, LINK = {}, {}  # Deviation of stature at one age, and its correlation with the body mass index.


def stature_curve(cohorts, sex, year=2024):
    born = np.clip(year - AGES, 1896, 1996).astype(int)
    # The youngest cohorts of the source reach 18 in 2014.
    return np.array([cohorts[b] for b in born]) / 100 - SHRINK[sex] * (np.clip(AGES - 30, 0, None) / 50) ** 2


def shares(groups):
    """People alive around each of AGES, as shares of all aged 18 and over."""
    count = np.zeros(len(AGES))
    for start, n in groups.items():
        if start >= 20:
            count[min(len(AGES) - 1, (start + 5) // 10 - 2)] += n
        elif start == 15:
            count[0] += .4 * n
    return count


def region(codes, cohorts, bands, people):
    """Merge countries: mixture means and deviations at each age."""
    out = {}
    for sex in SEXES:
        members = [c for c in codes if (c, sex) in cohorts and (c, sex) in bands and c in people]
        w = np.array([shares(people[c][sex]) for c in members])
        s = np.array([stature_curve(cohorts[(c, sex)], sex) for c in members])
        m, d = zip(*[bmi_curve(bands[(c, sex)]) for c in members])
        mean = lambda v: (w * v).sum(0) / w.sum(0)
        height, bmi = mean(s), mean(np.array(m))
        out[sex] = {'people': w.sum(0), 'stature': height,
                    'spread': np.sqrt(SPREAD[sex] ** 2 + mean((s - height) ** 2)),
                    'bmi': bmi, 'bmiSpread': np.sqrt(mean(np.array(d) ** 2 + (np.array(m) - bmi) ** 2))}
    return out


def with_children(entry, codes, births, people):
    """Add the share of women and of men with a child under three, at 20, 30, 40 and 50."""
    for sex in SEXES:
        members = [c for c in codes if c in births and c in people]
        w = np.array([shares(people[c][sex])[:4] for c in members])
        entry[sex]['children'] = (w * [parents(births[c], sex) for c in members]).sum(0) / w.sum(0)
    return entry


def pack(entry):
    total = sum(entry[s]['people'].sum() for s in SEXES)
    out = {}
    for sex in SEXES:
        e = entry[sex]
        out[sex] = {'people': [round(v / total, 4) for v in e['people']], 'stature': [round(v, 3) for v in e['stature']],
                    'spread': round(float(np.mean(e['spread'])), 4),
                    # The transformed index back as body mass: median, and its deviation on the transformed scale.
                    'bmi': [round(v ** (1 / BMI_POWER), 2) for v in -e['bmi']], 'bmiSpread': [round(v, 4) for v in e['bmiSpread']],
                    'children': [round(v, 3) for v in e['children']] + [0] * 4}
    return out


def brief(e):
    """One row of whole numbers: people per 10,000, stature in mm, index in tenths, its spread in 1/10,000, spread of stature in mm, parents per 1,000."""
    return [round(v * 1e4) for v in e['people']] + [round(v * 1e3) for v in e['stature']] + [round(v * 10) for v in e['bmi']] + \
        [round(v * 1e4) for v in e['bmiSpread']] + [round(e['spread'] * 1e3)] + [round(v * 1e3) for v in e['children'][:4]]


EU = 'AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE'.split()
EUROPE = EU + 'ALB AND BIH BLR CHE GBR ISL MDA MKD MNE NOR SRB UKR'.split()


def moments(fit, stature, bmi, age):
    """Mean and deviation of every dimension for people of known stature, index and age."""
    names, const, slope, trend, noise = fit
    m = const + np.c_[stature, bmi] @ slope.T + age_terms(age) @ trend.T
    return names, m, np.sqrt(np.diag(noise))


def report(survey, raw3, raw, fits):
    from math import erf
    rng = np.random.default_rng(1)
    line = lambda name, got, want, n: print(f'  {name:26s} n {n:5d}  mean {want.mean()*1e3:6.0f} model {got.mean()*1e3:+6.1f}   sd {want.std()*1e3:5.1f} model {got.std()*1e3:5.1f}   '
                                            + '  '.join(f'P{q} {np.percentile(want, q)*1e3:5.0f} {(np.percentile(got, q) - np.percentile(want, q))*1e3:+5.0f}' for q in (5, 95)))
    print('Army people left out of the fit, one in five. Model minus measured, mm')
    whole = survey.ansur
    for sex in SEXES:
        a = whole(sex)
        fold = rng.random(len(a['white'])) < .2
        survey.ansur = lambda s, a=a, fold=fold: {k: v[~fold] for k, v in a.items()}
        fit = structure(survey, sex, False, raw3, raw)
        survey.ansur = lambda s, a=a, fold=fold: {k: v[fold] for k, v in a.items()}
        t = ansur_table(survey, sex, False)
        names, m, sd = moments(fit, t['stature'], t['bmi'], a['age'][fold])
        print(sex)
        back = lambda v, p: np.exp(v) if p == 0 else v if p == 1 else (-v) ** (1 / p)
        for i, n in enumerate(names[2:], 2):
            draw = np.concatenate([m[:, i] + sd[i] * rng.standard_normal(len(m)) for _ in range(20)])
            got, want = back(draw, POWER[n]), back(t[n], POWER[n])
            line(n, got - (0 if got is want else 0), want, len(want))
    survey.ansur = whole
    print('Civilians, dimensions that took no part in the fit. The young show how far the landmarks of two surveys differ.')
    knee = NHANES3_KNEE(survey)
    for sex in SEXES:
        for name, mine, source, column, band in (('NHANES 2017-2023 arm, 20-45', 'shoulderElbowLength', raw, 'upperArmLength', (20, 46)),
                                                 ('NHANES 2017-2023 arm, 60+', 'shoulderElbowLength', raw, 'upperArmLength', (60, 91)),
                                                 ('NHANES III knee, 60+', 'kneeHeightSitting', {**raw3, 'knee': knee}, 'knee', (60, 91))):
            t, age, w = civil_plain(source, sex, column, band)
            names, m, sd = moments(fits['pooled'][sex], t['stature'], t['bmi'], age)
            i = names.index(mine)
            pick = rng.choice(len(w), 20000, p=w / w.sum())
            line(sex + ' ' + name, m[pick, i] + sd[i] * rng.standard_normal(len(pick)), t[column][pick], len(w))


def civil_plain(source, sex, column, band):
    POWER[column] = 1
    try:
        return civil_table(source, sex, ['stature', 'bmi', column], False, band)
    finally:
        del POWER[column]


def NHANES3_KNEE(survey):
    return survey.nhanes3(extra={'knee': 'BMPKNEE'})['knee']


def walkers(raw, sex, white):
    """Walking speed and knee strength from age, stature and body mass index, and how the rest goes together."""
    k = (raw['sex'] == sex) & (raw['w'] > 0) & np.isfinite(raw['stature'] + raw['bmi']) & (raw['white'] if white else True)
    # The survey records everybody over 85 as 85.
    a = (raw['age'] - 65) / 10
    X = np.c_[np.ones(len(a)), a, a * a, raw['stature'] - 1.65, np.log(raw['bmi'] / 27)]
    rows, rest = [], []
    for name in ('speed', 'strength'):
        on = k & np.isfinite(raw[name])
        b = solve(X[on], raw[name][on][:, None], raw['w'][on])[0][:, 0]
        rows.append(b)
        rest.append(raw[name] - X @ b)
    on = k & np.isfinite(rest[0] + rest[1])
    r, w = np.column_stack(rest)[on], raw['w'][on] / raw['w'][on].sum()
    c = (r * w[:, None]).T @ r
    return rows, [np.sqrt(c[0, 0]), np.sqrt(c[1, 1]), c[0, 1] / np.sqrt(c[0, 0] * c[1, 1])]


# France, 2022, people in ordinary homes: DREES, Enquete Autonomie, "Aides techniques", tables 1 and 2.
# Thousands of users at 25 to 59 and at 60 and over. Somebody can use several aids.
FRANCE = {'people': (28000, 16720), 'any': (287.8, 1543.1), 'stick': (223.4, 1264.1), 'rollator': (32.0, 421.5),
          'wheelchair': (59.1, 204.4), 'power_chair': (29.7, 29.8), 'cannot go 500 m alone in the chair': (16.1, 145.0)}
# Canes and walkers in the United States at 65 to 69, 70 to 74, ... 90 and over: Gell et al. 2015, table 2, percent.
GELL = {'age': (67.5, 72.5, 77.5, 82.5, 87.5, 93), 'cane': (8.6, 11.6, 16.3, 23.7, 32.5, 36.6), 'walker': (4.2, 6.0, 11, 14.5, 28.7, 49.5)}
logit, expit = lambda p: np.log(p / (1 - p)), lambda x: 1 / (1 + np.exp(-x))


def logistic(X, y, w):
    b = np.zeros(X.shape[1])
    for _ in range(40):
        p = expit(X @ b)
        b += np.linalg.solve((X * (w * p * (1 - p))[:, None]).T @ X, X.T @ (w * (y - p)))
    return b


def aid_rates(survey, people):
    """The one aid each person uses outdoors: a chair if they have one, else a rollator, else a stick."""
    us = survey.aids()
    terms = lambda age, female: np.c_[np.ones(np.shape(age)), (np.asarray(age) - 65) / 20, ((np.asarray(age) - 65) / 20) ** 2, np.broadcast_to(female, np.shape(age)),
                                      female * (np.asarray(age) - 65) / 20]
    X = terms(us['age'], us['female'])
    chair, walking = (logistic(X, us[k], us['w'] / us['w'].mean()) for k in ('chair', 'walking'))
    # How many of those who walk with an aid have a walker, and how many of the chairs are powered.
    g = {k: np.array(v) for k, v in GELL.items()}
    frame = np.polyfit(g['age'], logit(g['walker'] / (g['walker'] + g['cane'])), 1)
    powered = np.polyfit((45, 76), [logit(FRANCE['power_chair'][i] / (FRANCE['power_chair'][i] + FRANCE['wheelchair'][i])) for i in (0, 1)], 1)

    def usa(age, female):
        c, k = expit(terms(age, female) @ chair), expit(terms(age, female) @ walking)
        f, p = expit(np.polyval(frame, age)), expit(np.polyval(powered, age))
        return {'stick': k * (1 - f), 'rollator': k * f, 'wheelchair': c * (1 - p), 'power_chair': c * p}

    # France: the American rise with age and gap between the sexes, moved to meet the counts of both age bands.
    ages = np.arange(25, 100) + .5
    number = {sex: np.interp(ages, [a + 2.5 for a in sorted(people['FRA'][sex])], [people['FRA'][sex][a] for a in sorted(people['FRA'][sex])]) for sex in SEXES}
    bands = (ages < 60, ages >= 60)
    moved = lambda age, b: np.interp(age, (52, 68), b)
    one = [(FRANCE['any'][i] - FRANCE['wheelchair'][i] - FRANCE['power_chair'][i]) / (FRANCE['stick'][i] + FRANCE['rollator'][i]) for i in (0, 1)]
    shift = {}
    for aid in ('stick', 'rollator', 'wheelchair', 'power_chair'):
        want = [FRANCE[aid][i] * (one[i] if aid in ('stick', 'rollator') else 1) / FRANCE['people'][i] for i in (0, 1)]
        base = {sex: logit(usa(ages, sex == 'female')[aid]) for sex in SEXES}
        rate = lambda b: np.array([sum((number[s] * expit(base[s] + moved(ages, b)))[on].sum() for s in SEXES) / sum(number[s][on].sum() for s in SEXES) for on in bands])
        b = np.zeros(2)
        for _ in range(60):
            miss = np.log(rate(b) / want)
            J = np.column_stack([(np.log(rate(b + d)) - np.log(rate(b))) / 1e-4 for d in np.eye(2) * 1e-4])
            b -= np.linalg.solve(J, miss)
        shift[aid] = b
    europe = lambda age, female: {k: expit(logit(v) + moved(age, shift[k])) for k, v in usa(age, female).items()}
    pushed = np.interp(AGES, (45, 76), [FRANCE['cannot go 500 m alone in the chair'][i] / FRANCE['wheelchair'][i] for i in (0, 1)])
    table = lambda f: {k: {sex: [float(f'{v:.3g}') for v in f(AGES, sex == 'female')[k]] for sex in SEXES} for k in ('stick', 'rollator', 'wheelchair', 'power_chair')}
    return {'europe': table(europe), 'usa': table(usa)}, [round(float(v), 2) for v in pushed]


def aid_link(raw):
    """How closely slow walking and an aid go together: the correlation behind both."""
    on = np.isfinite(raw['speed']) & (raw['w'] > 0)
    a, w = (raw['age'][on] - 65) / 10, raw['w'][on] / raw['w'][on].sum()
    X = np.c_[np.ones(len(a)), a, a * a, raw['sex'][on] == 'male']
    z = raw['speed'][on] - X @ solve(X, raw['speed'][on][:, None], w)[0][:, 0]
    z, aid = z / np.sqrt((w * z * z).sum()), raw['aid'][on]
    t = inv(1 - w[aid].sum())
    return -float((w[aid] * z[aid]).sum() / (np.exp(-t * t / 2) / np.sqrt(2 * np.pi)))


def parents(births, sex):
    """Share with a child under three at the ages 20, 30, 40 and 50. Fathers are three years older."""
    age = np.arange(15, 60) + .5
    mother = age - 1.5 - (3 if sex == 'male' else 0)
    share = 3 * np.interp(mother, [a + 2.5 for a in sorted(births)], [births[a] for a in sorted(births)], 0, 0)
    X = np.column_stack([np.interp(age, AGES[:5], np.eye(5)[i]) for i in range(5)])[:, :4]
    b = np.maximum(np.linalg.lstsq(X, share, rcond=None)[0], 0)
    return b * share.sum() / (X @ b).sum()


def main():
    folder, check = sys.argv[1], '--check' in sys.argv
    survey = Surveys(folder)
    raw3, raw = survey.nhanes3(), survey.nhanes()
    for sex in SEXES:
        t, age, w = civil_table(raw, sex, ['stature', 'bmi'], True)
        X = np.c_[np.ones(len(age)), age_terms(age)]
        c = solve(X, np.c_[t['stature'], t['bmi']], w)[1]
        SPREAD[sex], LINK[sex] = float(np.sqrt(c[0, 0])), float(c[0, 1] / np.sqrt(c[0, 0] * c[1, 1]))
    fits = {name: {sex: structure(survey, sex, white, raw3, raw) for sex in SEXES} for name, white in (('european', True), ('pooled', False))}
    cohorts, (bands, names), people = survey.cohort_stature(), survey.bmi_bands(), survey.people()
    regions = {'europe': region(EUROPE, cohorts, bands, people), 'eu': region(EU, cohorts, bands, people),
               'world': region(sorted(names), cohorts, bands, people)}
    births = survey.births()
    countries = {c: region([c], cohorts, bands, people) for c in sorted(names) if (c, 'female') in cohorts and c in people}
    for codes, entry in [(EUROPE, regions['europe']), (EU, regions['eu']), (sorted(names), regions['world'])] + [([c], v) for c, v in countries.items()]:
        with_children(entry, codes, births, people)
    if check:
        return report(survey, raw3, raw, fits)

    write = lambda file, note, value: open(os.path.join(OUT, file), 'w').write(
        '// ' + note + '\n// Written by scripts/anthropometry/fit.py. Do not edit.\nexport default ' + json.dumps(value, separators=(',', ':')) + ';\n')
    data = {'dimensions': fits['pooled']['female'][0], 'powers': [POWER[n] for n in fits['pooled']['female'][0]], 'ages': AGES.astype(int).tolist()}
    sig = lambda v, n=4: float(f'{v:.{n}g}')
    for name, by_sex in fits.items():
        data[name] = {}
        for sex, (_, const, slope, trend, noise) in by_sex.items():
            rest = noise[2:, 2:]
            data[name][sex] = {'link': sig(LINK[sex], 3), 'constant': [sig(v, 6) for v in const[2:]], 'slope': [[sig(v, 5) for v in r] for r in slope[2:]],
                               'trend': [[sig(v, 4) for v in r] for r in trend[2:]],
                               'covariance': [sig(rest[i, j], 4) for i in range(len(rest)) for j in range(i + 1)]}
    steps = survey.walkers()
    write('walker-data.mjs', 'Usual walking speed and knee strength at 50 and over: NHANES 1999-2002.',
          {'ages': [50, 85], **{name: {sex: (lambda rows, rest: {'speed': [sig(v) for v in rows[0]], 'strength': [sig(v) for v in rows[1]],
                                                                 'spread': [sig(v, 3) for v in rest]})(*walkers(steps, sex, white))
                                       for sex in SEXES} for name, white in (('european', True), ('pooled', False))}})
    rates, pushed = aid_rates(survey, people)
    write('aid-data.mjs', 'Mobility aids by age and sex: DREES, Enquete Autonomie 2022 (France), NHIS 2022-2024 and NHATS 2011 (United States).',
          {'ages': AGES.astype(int).tolist(), 'rates': rates, 'pushed': pushed, 'link': sig(aid_link(steps), 2)})
    write('structure-data.mjs', 'How body dimensions go together: ANSUR II, NHANES III and NHANES 2017-2023.', data)
    source = {'stature': 'NCD-RisC, eLife 5:e13410 (2016), CC BY 4.0', 'bmi': 'NCD-RisC, Nature 653:510-518 (2026), CC BY 4.0',
              'people': 'UN World Population Prospects 2024, CC BY 3.0 IGO'}
    label = {'europe': 'Europe', 'eu': 'European Union', 'world': 'World'}
    write('region-data.mjs', TERMS + 'Stature and body mass index by age and sex in 2024.',
          {'source': source, 'year': 2024, 'regions': {k: {'name': label[k], 'structure': 'pooled' if k == 'world' else 'european', **pack(v)} for k, v in regions.items()}})
    write('country-data.mjs', TERMS + 'Stature and body mass index by age and sex in 2024, by ISO 3166 code.',
          {c: [names[c], int(c in EUROPE), *[brief(pack(v)[s]) for s in SEXES]] for c, v in countries.items()})


if __name__ == "__main__":
    main()
