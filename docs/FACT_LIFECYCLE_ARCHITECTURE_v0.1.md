# NeurOSA • Cykl życia faktów i ograniczeń

Faza B, 16 grudnia 2026. Punkt wejścia to `SharedKnowledge.lifecycle(projectId)`. Zmiany są lokalne. Migracja włącza się przy inicjalizacji repozytorium SQLite w tej wersji, dlatego testujemy wyłącznie na kopiach.

## Kontrakt i granice zaufania

Warstwa działa wewnątrz procesu. Nie dodaje endpointów, filtrów recall, narzędzi MCP ani uprawnień użytkownika. Projekt i mózg wyznaczają przestrzeń kluczy. Kod wywołujący odpowiada za uprawnienia. Pole actorId dokumentuje deklarowanego autora. Samo jego podanie nie potwierdza tożsamości.

Przykład dotyczy syntetycznej instancji SharedKnowledge i nowego projektu.

```ts
const lifecycle = knowledge.lifecycle("osa-sales");
const change = { actorId: "operator", reason: "Decyzja testowa", expectedRevision: 0 };
lifecycle.registerSubject("company:demofirm", "COMPANY", "DemoFirm", change);
lifecycle.linkSubjectAlias("company:demofirm", "DemoFirm", change);
lifecycle.excludeSubject("DemoFirm", "OUTREACH", change);
const result = lifecycle.resolveActionEligibility("company:demofirm", "CALL");
// DENIED
```

Identyfikatory i aliasy dzielą przestrzeń nazw. Reguła dopasowania obejmuje NFKC, normalizację odstępów i małe litery w języku polskim. displayName nie staje się automatycznie aliasem. Nowa nazwa wymaga jawnego przypisania. Brak przypisania oznacza UNKNOWN. Warianty nazw i błędne powiązania wymagają kontroli człowieka.

## Fakty

registerFact wiąże factId z podmiotem, dokumentem, konkretną rewizją oraz skrótem treści. Wymaga zdarzenia MEMORY_WRITTEN lub SOURCE_LINKED zgodnego z projektem i mózgiem. Dla pary dokument–rewizja dozwolony jest jeden fakt w danym projekcie i mózgu. Wielowątkowe dokumenty wymagają wcześniejszego rozdzielenia. Stare wpisy bez rejestracji zwracają null przy odczycie stanu, a ocena ich przydatności do działania zwraca UNKNOWN przy braku nadrzędnego zakazu.

| Stan       | Możliwe przejścia                           |
| ---------- | ------------------------------------------- |
| UNKNOWN    | OPEN, CLOSED, EXCLUDED                      |
| OPEN       | CLOSED, EXCLUDED, SUPERSEDED                |
| CLOSED     | OPEN przez reopenFact, EXCLUDED, SUPERSEDED |
| EXCLUDED   | Brak odblokowania w Fazie B                 |
| SUPERSEDED | Stan końcowy                                |

Tworzenie używa expectedRevision 0. Zmiana wymaga bieżącej rewizji faktu, uzasadnienia i autora. Konflikt lub niedozwolone przejście przerywa operację. Powtórzenie wykluczenia zwraca konflikt bez dodatkowego zdarzenia. Własne operacje cyklu życia nie przechowują osobnych kluczy ponawiania. Zapis dokumentów zachowuje dotychczasowe potwierdzenia idempotencji.

Następca musi być otwartym faktem z bieżącym, dostępnym dokumentem tego samego podmiotu w tym samym projekcie i mózgu. Kilka faktów może wskazywać wspólnego następcę. Zastąpiony fakt nie może ponownie zostać następcą. Daty rejestrują okres obowiązywania. Brak harmonogramu zmian przyszłych.

## Ocena działania

1. Rozpoznaj podmiot i zakres. Nieznane dane zwracają UNKNOWN.
2. Zastosuj trwałe ograniczenia podmiotu przed oceną faktu. Wykluczenie obowiązuje bez terminu końcowego. Cofnięcie nie ma implementacji w tej fazie. Typ zdarzenia cofnięcia jest zarezerwowany.
3. Brak faktu, inny podmiot lub stan UNKNOWN dają UNKNOWN. Fakt zakończony, wykluczony lub zastąpiony daje DENIED.
4. Archiwum, kosz lub niedostępny dokument wykluczają działanie. Zmiana rewizji lub treści względem dowodu daje REQUIRES_APPROVAL. Wyłącznie aktualny OPEN bez ograniczenia daje ELIGIBLE.

Zakresy ALL_ACTIONS, OUTREACH i FOLLOW_UP są traktowane zachowawczo. Każdy z nich pokrywa wszystkie zdefiniowane kanały oraz TASK_CREATION. Zapytanie o zakres ogólny również zostaje zablokowane przy węższym zakazie. EMAIL i CALL pozostają niezależne przy bezpośrednim pytaniu o kanał. W tej wersji zakres TASK_CREATION nie rozróżnia celu zadania. Reguła może objąć także zadania administracyjne.

ELIGIBLE oznacza jedynie pozytywny wynik oceny pamięci. Wyniki UNKNOWN, REQUIRES_APPROVAL i błędy odczytu nie stanowią zgody. Warstwa wykonawcza musi osobno sprawdzić uprawnienia i ponowić ocenę tuż przed akcją.

## Spójność i koszt

Migracja 4 dodaje memory_subjects, memory_subject_aliases, memory_fact_lifecycle i memory_subject_restrictions. Nie modyfikuje historycznych wpisów. Klucze obce łączą bieżący stan z ledgerem i rewizjami. Zmiana stanu oraz zdarzenie z poprzednim identyfikatorem i obrazem wiersza korzystają ze wspólnej transakcji IMMEDIATE.

verifyLifecycleConsistency porównuje odtworzony stan z tabelami i weryfikuje treść powiązanych rewizji. Niezgodność daje FAIL, nieoczekiwany błąd daje UNKNOWN. Standardowe operacje domenowe przerywają pracę przy błędzie integralności. Mechanizm nie zapewnia niezależnego zewnętrznego poświadczenia całej bazy.

Każde wywołanie sprawdza cały ledger, tabele cyklu życia i rewizje. Koszt rośnie wraz z pamięcią. Odczyty IMMEDIATE konkurują z zapisami. Rozbieżność w jednym projekcie może zablokować obsługę innych projektów tej bazy. Przed podłączeniem do częstego recall zalecamy pomiar obciążenia i ocenę zbiorczą w jednej transakcji.

## Odzyskiwanie

Wykonać spójną kopię przez SQLite backup z uwzględnieniem WAL. Sprawdzić sumę SHA-256, integrity_check, foreign_key_check, liczbę dokumentów, sesje, rewizje i końcowy hash ledgeru. Po migracji sprawdzić historyczny prefiks zdarzeń i zgodność danych. Błąd SQL cofa migrację V4. Poprzedni runtime odrzuca nowszy schemat.

Bez nowych zapisów można odtworzyć sprawdzoną kopię V3 na osobnej ścieżce. Po zapisach V4 zachować V4 i jej log, wyodrębnić różnice i uzgodnić decyzje przed przywróceniem pracy. Stara kopia nie zawiera późniejszych wykluczeń. Nie kasować zdarzeń ani nie obniżać numeru wersji ręcznie. Faza B nie dostarcza automatycznego przenoszenia nowych decyzji do V3.
