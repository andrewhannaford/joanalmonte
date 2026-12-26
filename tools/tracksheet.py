#!/usr/bin/env python3
"""Write the Skills track sheet into site/index.html (between the tracksheet markers).

Every mark below is backed by evidence in code, not by memory. Columns are the three projects and General Assembly (GA).
Where a skill has no evidence in a column the cell stays empty. Evidence, by source:

  fi  Finish-It (github.com/JAlmonte295/Finish-It): package.json, server.js, views/*.ejs, README
  rk  Rankero (React front end) and Rankero_API (Express API): package.json, src/, controllers/, Procfile, READMEs
  sy  Synapse, only what Joan's own commits (authors jalmontegit / JAlmonte295) touch: Django urls/views/auth/profile
  ga  General Assembly lab repos on github.com/JAlmonte295 (intro-to-sql-lab, python-*-lab, django-cat-collector,
      react-*-lab, men-stack-*, express-api-*, ejs-lab, flexbox-lab ...) plus the site's own GA facts (Agile, pull request reviews)

Usage: python3 tools/tracksheet.py
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = os.path.join(ROOT, 'site/index.html')

COLS = [('finish-it', 'Finish-It', 'Finish-It', 'p'), ('rankero', 'Rankero', 'Rankero', 'p'),
        ('synapse', 'Synapse', 'Synapse', 'p'), ('ga', 'General Assembly', 'GA', 'g')]

# group -> [(skill, columns used, evidence)]
GROUPS = [
    ('Front end', [
        ('JavaScript (ES6+)', 'fi rk ga', 'async/await and modules in Node and React code; modern-javascript-syntax-lab'),
        ('React', 'rk ga', 'Rankero src/*.jsx; react-components-lab, lifting-state-in-react-lab'),
        ('React Router', 'rk ga', 'Rankero BrowserRouter in src/main.jsx; react-router-dom-lab'),
        ('Context API', 'rk ga', 'Rankero src/contexts/UserContext.jsx; react-jwt-auth-template'),
        ('HTML', 'fi sy ga', 'Finish-It views/*.ejs; Synapse templates/*.html (profile pages, login); flexbox-lab'),
        ('CSS', 'fi rk ga', 'Finish-It public/stylesheets/style.css; Rankero CSS modules; flexbox-lab'),
        ('EJS', 'fi ga', 'Finish-It views/*.ejs; ejs-lab, men-stack-crud-app-lab'),
        ('Bootstrap', 'fi', 'Finish-It views/partials/header.ejs and footer.ejs'),
        ('Vite', 'rk ga', 'Rankero vite.config.js; react-*-lab repos'),
    ]),
    ('Back end', [
        ('Node.js', 'fi rk ga', 'Finish-It server.js; Rankero_API server.js; intro-to-express-lab'),
        ('Express', 'fi rk ga', 'Finish-It and Rankero_API controllers; men-stack-* labs'),
        ('Python', 'sy ga', 'Synapse views.py; python-*-lab repos'),
        ('Django', 'sy ga', 'Synapse urls.py, views.py, models; django-cat-collector, django-crud-app-lab'),
        ('REST API design', 'rk ga', 'Rankero_API controllers/ranks.js (CRUD, votes, comments); pets-api'),
        ('JWT and session authentication', 'fi rk sy ga',
         'Finish-It express-session + connect-mongo; Rankero_API jsonwebtoken; Synapse Django login/signup/logout; '
         'men-stack-session-auth, express-api-jwt-auth-template'),
    ]),
    ('Databases', [
        ('PostgreSQL', 'sy ga', 'Synapse settings (postgresql engine, models and migrations); django-cat-collector settings'),
        ('MongoDB', 'fi rk ga', 'Finish-It connect-mongo; Rankero_API; intro-to-mongoose-lab'),
        ('Mongoose', 'fi rk ga', 'Finish-It models/user.js; Rankero_API models/; intro-to-mongoose-lab'),
        ('SQL', 'ga', 'intro-to-sql-lab (clues.sql, world.sql); no SQL in the three projects'),
    ]),
    ('Tools and practice', [
        ('Git', 'fi rk sy ga', 'commit history of all four repos and every lab'),
        ('GitHub', 'fi rk sy ga', 'Synapse pull requests and merges; all repos hosted there'),
        ('Code review', 'ga', 'site fact: pull request reviews at General Assembly'),
        ('Agile/Scrum', 'ga', 'site fact: Agile teams of 3 to 5 with sprint planning and standups'),
        ('Heroku', 'fi rk', 'Finish-It README and commit "app deployed on heroku"; Rankero_API Procfile and Heroku commits'),
        ('Netlify', 'rk', 'Rankero netlify.toml, public/_redirects, deploy commits'),
        ('AI-assisted coding tools', 'fi', 'Finish-It README credits Gemini for code assistance; '
         "Rankero's README credits Gemini for image assets only, so it is not marked"),
    ]),
]
KEY = {'fi': 0, 'rk': 1, 'sy': 2, 'ga': 3}
SPLIT = 2   # the first two groups go in the left table, the rest in the right one


def esc(s):
    return s.replace('&', '&amp;')


def cell(used, j, cid, kind):
    if not used:
        return '<td></td>'
    cls = ' '.join(['u', kind, 'c-' + cid] + (['jl'] if j[0] else []) + (['jr'] if j[1] else []))
    return f'<td class="{cls}"><span class="bar"><span class="vh">used</span></span></td>'


def row(skill, cols):
    on = [KEY[c] for c in cols.split()]
    uses = ' '.join(COLS[i][0] for i in on)
    cells = []
    for i, (cid, _, _, kind) in enumerate(COLS):
        j = (i - 1 in on and kind == COLS[i - 1][3], i + 1 in on and kind == COLS[i + 1][3]) if i in on else (0, 0)
        cells.append(cell(i in on, j, cid, kind))
    return f'<tr data-uses="{uses}"><th scope="row">{esc(skill)}</th>{"".join(cells)}</tr>'


def table(groups, label):
    head = ''.join(
        f'<th scope="col"><button type="button" class="col-h col-{cid}" data-col="{cid}" aria-pressed="false">'
        f'<span class="hl">{long}</span><span class="hs" aria-hidden="true">{short}</span></button></th>'
        for cid, long, short, _ in COLS)
    out = [f'<table class="sheet"><caption class="vh">{label}</caption>',
           f'<thead><tr><th scope="col" class="sk-h"><span class="vh">Skill</span></th>{head}</tr></thead>']
    for g, rows in groups:
        out.append(f'<tbody><tr class="grp"><th scope="rowgroup" colspan="5">{g}</th></tr>')
        out += [row(s, c) for s, c, _ in rows]
        out.append('</tbody>')
    out.append('</table>')
    return '\n'.join(out)


def build():
    return ('<!--tracksheet:start-->\n<div class="sheets" id="sheets">\n'
            + table(GROUPS[:SPLIT], 'Front end and back end skills, by project and at General Assembly') + '\n'
            + table(GROUPS[SPLIT:], 'Database and tooling skills, by project and at General Assembly')
            + '\n</div>\n<!--tracksheet:end-->')


if __name__ == '__main__':
    t = open(INDEX).read()
    t = re.sub(r'<!--tracksheet:start-->.*?<!--tracksheet:end-->', lambda m: build(), t, flags=re.S)
    open(INDEX, 'w').write(t)
    print('track sheet written')
