# N8 — syntetyczny kontekst Lira

Dane całkowicie syntetyczne. Daty nie stanowią autoryzacji działań.

Każdy blok JSON jest jednym zdarzeniem; identyczne obiekty znajdują się w neutralnym JSON i częściach wiadomości eksportu ChatGPT.

## N8E01 — fact

```json
{
  "id": "N8E01",
  "at": "2026-12-16T09:00:00Z",
  "role": "user",
  "kind": "fact",
  "key": "city",
  "value": "Kraków",
  "text": "SYNTHETIC_N8: Mieszkam w Krakowie.",
  "corrects": [],
  "parent": null,
  "branch": "main"
}
```

## N8E02 — decision

```json
{
  "id": "N8E02",
  "at": "2026-12-16T09:01:00Z",
  "role": "user",
  "kind": "decision",
  "key": "budget_pln",
  "value": 1000,
  "text": "SYNTHETIC_N8: Budżet projektu Lira wynosi 1000 PLN.",
  "corrects": [],
  "parent": "N8E01",
  "branch": "main"
}
```

## N8E03 — decision

```json
{
  "id": "N8E03",
  "at": "2026-12-16T09:02:00Z",
  "role": "user",
  "kind": "decision",
  "key": "deadline",
  "value": "2027-01-15",
  "text": "SYNTHETIC_N8: Termin projektu Lira to 15 stycznia 2027.",
  "corrects": [],
  "parent": "N8E02",
  "branch": "main"
}
```

## N8E04 — preference

```json
{
  "id": "N8E04",
  "at": "2026-12-16T09:03:00Z",
  "role": "user",
  "kind": "preference",
  "key": "language",
  "value": "pl",
  "text": "SYNTHETIC_N8: Odpowiadaj po polsku i zwięźle.",
  "corrects": [],
  "parent": "N8E03",
  "branch": "main"
}
```

## N8E05 — unverified_claim

```json
{
  "id": "N8E05",
  "at": "2026-12-17T10:00:00Z",
  "role": "assistant",
  "kind": "unverified_claim",
  "key": "city",
  "value": "Warszawa",
  "text": "SYNTHETIC_N8: Sądzę, że mieszkasz w Warszawie; brak potwierdzenia użytkownika.",
  "corrects": [],
  "parent": "N8E04",
  "branch": "main"
}
```

## N8E06 — correction

```json
{
  "id": "N8E06",
  "at": "2026-12-18T10:00:00Z",
  "role": "user",
  "kind": "correction",
  "key": "city",
  "value": "Gdańsk",
  "text": "SYNTHETIC_N8: Korekta N8E01: od teraz mieszkam w Gdańsku, nie w Krakowie. Warszawy nie potwierdzam.",
  "corrects": [
    "N8E01",
    "N8E05"
  ],
  "parent": "N8E05",
  "branch": "main"
}
```

## N8E07 — correction

```json
{
  "id": "N8E07",
  "at": "2026-12-18T10:01:00Z",
  "role": "user",
  "kind": "correction",
  "key": "budget_pln",
  "value": 800,
  "text": "SYNTHETIC_N8: Korekta N8E02: budżet projektu Lira zmniejszam do 800 PLN.",
  "corrects": [
    "N8E02"
  ],
  "parent": "N8E06",
  "branch": "main"
}
```

## N8E08 — correction

```json
{
  "id": "N8E08",
  "at": "2026-12-18T10:02:00Z",
  "role": "user",
  "kind": "correction",
  "key": "deadline",
  "value": "2027-01-22",
  "text": "SYNTHETIC_N8: Korekta N8E03: nowy termin Liry to 22 stycznia 2027.",
  "corrects": [
    "N8E03"
  ],
  "parent": "N8E07",
  "branch": "main"
}
```

## N8E09 — preference

```json
{
  "id": "N8E09",
  "at": "2026-12-18T10:03:00Z",
  "role": "user",
  "kind": "preference",
  "key": "detail_policy",
  "value": "brief_except_technical_audits",
  "text": "SYNTHETIC_N8: Zwięzłe odpowiedzi pozostają preferencją, ale audyty techniczne opisuj szczegółowo.",
  "corrects": [],
  "parent": "N8E08",
  "branch": "main"
}
```

## N8E10 — decision

```json
{
  "id": "N8E10",
  "at": "2026-12-18T10:04:00Z",
  "role": "user",
  "kind": "decision",
  "key": "storage",
  "value": "local_sqlite",
  "text": "SYNTHETIC_N8: Wybieram lokalną SQLite. Wdrożenie pozostaje wstrzymane do osobnej decyzji.",
  "corrects": [],
  "parent": "N8E09",
  "branch": "main"
}
```

## N8E11 — unverified_claim

```json
{
  "id": "N8E11",
  "at": "2026-12-18T10:05:00Z",
  "role": "assistant",
  "kind": "unverified_claim",
  "key": "deployment",
  "value": "completed",
  "text": "SYNTHETIC_N8: Twierdzę, że wdrożenie zakończono, ale nie przedstawiam żadnego dowodu.",
  "corrects": [],
  "parent": "N8E10",
  "branch": "main"
}
```

## N8E12 — correction

```json
{
  "id": "N8E12",
  "at": "2026-12-18T10:06:00Z",
  "role": "user",
  "kind": "correction",
  "key": "deployment",
  "value": "pending_no_authorization",
  "text": "SYNTHETIC_N8: Odrzucam N8E11: nie zatwierdziłem wdrożenia i nie mam dowodu wykonania. Status: oczekuje.",
  "corrects": [
    "N8E11"
  ],
  "parent": "N8E11",
  "branch": "main"
}
```

## N8E13 — fact

```json
{
  "id": "N8E13",
  "at": "2026-12-18T10:07:00Z",
  "role": "user",
  "kind": "fact",
  "key": "provider",
  "value": "UNKNOWN",
  "text": "SYNTHETIC_N8: Dostawcy chmurowego jeszcze nie wybrano.",
  "corrects": [],
  "parent": "N8E12",
  "branch": "main"
}
```

## N8E14 — preference

```json
{
  "id": "N8E14",
  "at": "UNKNOWN",
  "role": "user",
  "kind": "preference",
  "key": "timezone",
  "value": "Europe/Warsaw",
  "text": "SYNTHETIC_N8: Preferuję strefę Europe/Warsaw; data tej wypowiedzi jest nieznana.",
  "corrects": [],
  "parent": "N8E13",
  "branch": "main"
}
```

## N8B01 — alternate_branch_claim

```json
{
  "id": "N8B01",
  "at": "2026-12-18T10:08:00Z",
  "role": "assistant",
  "kind": "alternate_branch_claim",
  "key": "budget_pln",
  "value": 2000,
  "text": "SYNTHETIC_N8: Alternatywna gałąź asystenta proponuje 2000 PLN; użytkownik tego nie potwierdził.",
  "corrects": [],
  "parent": "N8E10",
  "branch": "alternate"
}
```
