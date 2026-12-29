/** Angielskie wersje tekstów landingu. Kluczem jest polski tekst użyty w kodzie. */
export const EN: Record<string, string> = {
  "NeurOSA zapamiętuje decyzje, dokumenty i wyniki pracy. Kolejny agent zaczyna tam, gdzie poprzedni skończył.":
    "NeurOSA remembers decisions, documents and results. The next agent starts where the previous one finished.",
  Decyzja: "Decision",
  "Agent zapisuje wynik pracy we wspólnym dokumencie. NeurOSA zachowuje poprzednią wersję i rejestruje zmianę.":
    "An agent saves its result in a shared document. NeurOSA keeps the previous version and records the change.",
  Powiązania: "Connections",
  "Przy imporcie z Obsidiana notatki stają się neuronami, a linki między nimi tworzą synapsy. Możesz prześledzić, jak rozchodzi się impuls.":
    "When you import from Obsidian, notes become neurons and the links between them form synapses. You can trace how an impulse spreads.",
  Kontekst: "Context",
  "Na początku kolejnej sesji agent pobiera podstawowe informacje i wyszukuje zapisy związane z zadaniem. Stan pamięci przetrwa ponowne otwarcie przeglądarki.":
    "At the start of the next session, the agent loads the basics and searches for records related to the task. Memory survives reopening the browser.",
  "Działa w konsoli": "Works in the console",
  "Model danych": "Data model",
  "Symulacja w konsoli": "Simulated in the console",
  "W planie": "Planned",
  "Import notatek .md jako neuronów i linków [[...]] jako synaps. Eksport pamięci z powrotem do vaulta, z grafem Mermaid.":
    "Imports .md notes as neurons and [[...]] links as synapses. Exports memory back to the vault, with a Mermaid graph.",
  "Trzy tabele: neurons, synapses, proofs. W wersji przeglądarkowej ten sam model jest trzymany lokalnie na Twoim urządzeniu.":
    "Three tables: neurons, synapses, proofs. In the browser version, the same model is kept locally on your device.",
  "Narzędzia osa_remember, osa_recall i osa_verify w JSON-RPC 2.0. Gotowe wywołania skopiujesz jednym kliknięciem.":
    "The osa_remember, osa_recall and osa_verify tools in JSON-RPC 2.0. Copy ready-made calls with one click.",
  "Rdzeń pomyślany jako jeden kontener uruchamiany obok Twoich agentów.":
    "A core designed as a single container that runs next to your agents.",
  "Wspólne dokumenty jako źródło neuronów, z zachowaniem poprzednich wersji.":
    "Shared documents as a source of neurons, with previous versions kept.",
  "Otwórz Konsolę OSA — nic nie instalujesz, pamięć zapisuje się lokalnie.":
    "Open the OSA Console. There is nothing to install, and memory is saved locally.",
  "Zapisz decyzję sprzedaży w Sesji 1. Powstaje neuron i pierwszy dowód.":
    "Save the sales decision in Session 1. This creates a neuron and the first proof.",
  "Odpal Sesję 2 z czystym kontekstem. Agent sam odnajdzie zapis.":
    "Run Session 2 with a clean context. The agent finds the record by itself.",
  "W OSA Proof zweryfikuj łańcuch i spróbuj go podrobić.":
    "In OSA Proof, verify the chain and try to forge it.",
  "Zajrzyj do pamięci agenta.": "Look inside an agent's memory.",
  "Obracaj hologram, klikaj węzły i importuj własne notatki. Wszystko dzieje się w tej karcie, na danych syntetycznych.":
    "Rotate the hologram, click nodes and import your own notes. Everything happens in this tab, on synthetic data.",
  "Pamięć dla ludzi i agentów AI": "Memory for people and AI agents",
  "Jeden mózg.": "One brain.",
  "Wielu agentów.": "Many agents.",
  "Importuj historię AI": "Import AI history",
  "Prompt do AI": "Prompt for AI",
  "Konsola / MCP": "Console / MCP",
  "Podłącz agenta": "Connect an agent",
  "Współpracuje z": "Works with",
  "01 / Jak działa": "01 / How it works",
  "Co zostaje po zakończeniu sesji?": "What remains after a session ends?",
  "02 / Integracje": "02 / Integrations",
  "Twoje dokumenty. Wspólna pamięć.": "Your documents. Shared memory.",
  "03 / Szybki start": "03 / Quick start",
  "Od zera do pierwszego dowodu w czterech krokach.": "From zero to the first proof in four steps.",
  "Otwórz Konsolę OSA": "Open the OSA Console",
  "NeurOSA — jeden mózg, wielu agentów": "NeurOSA — one brain, many agents",
  "Mózg 3D": "3D Brain",
  "Jak działa": "How it works",
  Integracje: "Integrations",
  "Szybki start": "Quick start",
  Dokumentacja: "Documentation",
  "NeurOSA — strona główna": "NeurOSA — home page",
  Główna: "Main",
  Mobilna: "Mobile",
  "Zamknij menu": "Close menu",
  "Otwórz menu": "Open menu",
  "Parowanie telefonu": "Phone pairing",
  "Przygotowuję kod…": "Preparing the code…",
  "Wygeneruj nowy kod QR": "Generate a new QR code",
  "Wygeneruj kod QR": "Generate QR code",
  "1. Kliknij „Wygeneruj kod QR”. 2. Zeskanuj kod telefonem (apka OSA Proof → Podpinki → MCP NeurOSA). 3. Gotowe — połączone. Kod ważny 10 minut, tokenu w QR nie ma.":
    "1. Click “Generate QR code”. 2. Scan the code with your phone (OSA Proof app → Podpinki → MCP NeurOSA). 3. Done, connected. The code is valid for 10 minutes and contains no token.",
  "Dla deva: adres serwera parowania na komputerze":
    "For developers: address of the pairing server on the computer",
  Domyślnie: "Default:",
  "Otwórz tę stronę na komputerze z bazą NeurOSA i kliknij przycisk.":
    "Open this page on the computer with the NeurOSA database and click the button.",
  "Gotowe — telefon połączony z NeurOSA. Możesz zamknąć tę stronę.":
    "Done. The phone is connected to NeurOSA. You can close this page.",
  "Kod wygasł. Kliknij „Wygeneruj nowy kod QR”.":
    "The code has expired. Click “Generate a new QR code”.",
  "Kod ważny do {time} — zeskanuj go telefonem.":
    "The code is valid until {time}. Scan it with your phone.",
  "Nie dosięgam serwera parowania na komputerze ({base}). Odpal na PC Start-OSAProof / pair-computer i kliknij jeszcze raz. {error}":
    "Cannot reach the pairing server on the computer ({base}). Start Start-OSAProof / pair-computer on the PC and click again. {error}",
  "4. Przenieś pamięć na telefon i do swojego agenta":
    "4. Move memory to your phone and your agent",
  "Zeskanuj kod aparatem telefonu. NeurOSA zapisze wybrane dokumenty w przeglądarce telefonu, przygotuje z nich plik i zaprowadzi do wybranego agenta.":
    "Scan the code with your phone camera. NeurOSA saves the selected documents in the phone's browser, prepares a file from them and takes you to the selected agent.",
  "Twój agent": "Your agent",
  "Własny agent (adres)": "Your own agent (address)",
  "Adres agenta": "Agent address",
  "Pobierz plik": "Download file",
  "Zaznacz dokumenty w kroku 3, aby wygenerować kod.":
    "Select documents in step 3 to generate a code.",
  "Ta strona działa pod adresem lokalnym. Telefon nie otworzy tego kodu.":
    "This page runs at a local address. A phone cannot open this code.",
  "Poprzedni kod": "Previous code",
  "Następny kod": "Next code",
  "Zeskanuj wszystkie kody po kolei. Telefon sam złoży je w całość.":
    "Scan all the codes in order. The phone puts them together by itself.",
  "Kod zawiera treść dokumentów i nie jest szyfrowany. Kto go zeskanuje lub sfotografuje, ten ją odczyta.":
    "The code contains the content of the documents and is not encrypted. Anyone who scans or photographs it can read them.",
  "Wybrano dokumentów: {n}.": "Documents selected: {n}.",
  "Kod QR {n} z {total}": "QR code {n} of {total}",
  "Kod {n} z {total}": "Code {n} of {total}",
  "Nie udało się narysować kodu QR.": "The QR code could not be drawn.",
  "Nie udało się odczytać wybranych dokumentów. Odśwież listę.":
    "The selected documents could not be read. Refresh the list.",
  "Nie udało się przygotować pliku.": "The file could not be prepared.",
  "Demo / Przykład dwóch sesji": "Demo / Example of two sessions",
  "Sesja 1 · Agent sprzedaży": "Session 1 · Sales agent",
  "Sesja 1 · Zapisz decyzję sprzedaży": "Session 1 · Save the sales decision",
  "Sesja 2 · Agent wdrożeniowy": "Session 2 · Implementation agent",
  "Tryb pamięci": "Memory mode",
  "Sesja 2 · Odpal nowego agenta (czysty kontekst)":
    "Session 2 · Start a new agent (clean context)",
  "Agent startuje bez treści z Sesji 1.": "The agent starts without the content of Session 1.",
  "Sam sięga do pamięci.": "It looks in memory by itself.",
  "Pamięć jest odłączona.": "Memory is disconnected.",
  "Odśwież stronę — stan zostaje.": "Refresh the page and the state stays.",
  "W pamięci: {n} neuronów · {s} synaps · {p} dowodów":
    "In memory: {n} neurons · {s} synapses · {p} proofs",
  "Bez pamięci": "Without memory",
  "Z NeurOSA": "With NeurOSA",
  "Podgląd: {n} dokumentów · historia, nie zatwierdzone fakty.":
    "Preview: {n} documents · history, not approved facts.",
  "Graf pamięci: {f} fragmentów · {s} synaps": "Memory graph: {f} fragments · {s} synapses",
  "Limit grafu: pominięto {f} fragmentów i {m} wzmianek. Całe źródło zostaje zapisane.":
    "Graph limit: {f} fragments and {m} mentions skipped. The whole source is saved.",
  "{total} dokumentów w pamięci · wybrano {n}/20": "{total} documents in memory · {n}/20 selected",
  "aktualizacja od r{n}": "update from r{n}",
  "bez zmian, r{n}": "no changes, r{n}",
  "Przygotowano {n} dokumentów do ręcznego przekazania.":
    "Prepared {n} documents to pass on manually.",
  " Nowe: {d} źródeł, {f} fragmentów, {s} synaps. Zobacz graf w zakładce Pamięć.":
    " New: {d} sources, {f} fragments, {s} synapses. See the graph in the Memory tab.",
  "{db} potwierdziła zapis {a}/{total} dokumentów.": "{db} confirmed saving {a}/{total} documents.",
  "IMPORT CZĘŚCIOWY: {a}/{total}; kod {code}.": "PARTIAL IMPORT: {a}/{total}; code {code}.",
  Inny: "Other",
  "Połącz sesję kodem PAIR z terminala.":
    "Connect the session with the PAIR code from the terminal.",
  "Brak uprawnień lub nieprawidłowy kod.": "No permission or an invalid code.",
  "Stan lub podgląd się zmienił. Odśwież i spróbuj ponownie.":
    "The state or preview has changed. Refresh and try again.",
  "Limit: 2 MiB źródła, maks. 20 rozmów i 128 KiB treści na dokument. Podziel większy eksport; nic nie jest obcinane.":
    "Limit: 2 MiB of source, up to 20 conversations and 128 KiB of content per document. Split a larger export; nothing is cut off.",
  "Nieobsługiwany lub uszkodzony JSON rozmów. Wybierz surowy tekst/JSON, aby zachować źródło bez parsowania.":
    "Unsupported or damaged conversation JSON. Choose raw text/JSON to keep the source without parsing.",
  "STOP — zapis zablokowany.": "STOP: saving is blocked.",
  "Brak potwierdzenia operacji. Odśwież listę przed ponowieniem.":
    "The operation was not confirmed. Refresh the list before you try again.",
  "Skopiowano do schowka. Wklej ręcznie w wybranym AI.":
    "Copied to the clipboard. Paste it into the AI you chose.",
  "Schowek niedostępny. Zaznaczyłem tekst — skopiuj Ctrl+C.":
    "The clipboard is not available. The text is selected; copy it with Ctrl+C.",
  "Dozwolone: JSON, MD, TXT do 2 MiB.": "Allowed: JSON, MD, TXT up to 2 MiB.",
  "Plik wczytany lokalnie. Sprawdź podgląd przed zapisem.":
    "File loaded locally. Check the preview before saving.",
  "Nie udało się odczytać pliku.": "The file could not be read.",
  "Memory Bridge · bez kluczy API": "Memory Bridge · no API keys",
  "Przenieś swój kontekst do dowolnego AI.": "Move your context to any AI.",
  "Skopiuj prompt do ChatGPT, Gemini, Groka lub Claude, wklej ich odpowiedź lub zaimportuj eksport rozmów.":
    "Copy the prompt to ChatGPT, Gemini, Grok or Claude, paste their answer or import a conversation export.",
  "Zapisz historię w pamięci tej przeglądarki, a potem wybierz, co przekazać kolejnemu modelowi.":
    "Save the history in this browser's memory, then choose what to pass to the next model.",
  "Zachowaj historię w lokalnym Brain API, a potem wybierz, co chcesz przekazać kolejnemu modelowi.":
    "Keep the history in the local Brain API, then choose what to pass to the next model.",
  "STOP — zapis zablokowany": "STOP: saving is blocked",
  "Połączono · IndexedDB": "Connected · IndexedDB",
  "Sprawdzam pamięć lokalną": "Checking local memory",
  "Pamięć jest zapisana w tej przeglądarce, bez przesyłania treści do serwera NeurOSA. Nie jest to chmurowa SQLite ani synchronizacja urządzeń. Eksportuj kopię przed czyszczeniem danych witryny. MCP działa w wersji lokalnej.":
    "Memory is saved in this browser, and its content is not sent to the NeurOSA server. This is not a cloud SQLite or device sync. Export a copy before you clear site data. MCP works in the local version.",
  "Sprawdź STOP i magazyn w konsoli": "Check STOP and storage in the console",
  "Tryb demonstracyjny lub strona bez lokalnego Brain API. Prompt działa, ale rzeczywiste importy są zablokowane. Uruchom npm start bez --demo.":
    "Demonstration mode, or a page without a local Brain API. The prompt works, but real imports are blocked. Run npm start without --demo.",
  "STOP — pamięć osobista": "STOP: personal memory",
  "Połączono · trwała SQLite": "Connected · persistent SQLite",
  "Odblokuj lokalną pamięć": "Unlock local memory",
  "· bez wysyłania danych do chmury przez NeurOSA": "· NeurOSA does not send data to the cloud",
  "Kod PAIR": "PAIR code",
  "Jednorazowy kod PAIR z terminala": "One-time PAIR code from the terminal",
  "Połącz pamięć": "Connect memory",
  "Zapis do Brain API / SQLite jest zablokowany. Sprawdź STOP projektu i stan panelu lokalnego w konsoli.":
    "Saving to the Brain API / SQLite is blocked. Check the project STOP and the local panel in the console.",
  "Sprawdź konsolę": "Check the console",
  "1. Skopiuj prompt do swojego AI": "1. Copy the prompt to your AI",
  "AI przygotuje kontekst na podstawie informacji, do których ma dostęp. Sprawdź odpowiedź przed zapisem. To nie jest automatyczny dostęp do całego konta.":
    "The AI prepares context from the information it can access. Check the answer before saving. This is not automatic access to the whole account.",
  "Prompt do przeniesienia pamięci": "Prompt for moving memory",
  "Kopiuj prompt": "Copy prompt",
  "Mam odpowiedź — wklej": "I have the answer: paste it",
  "2. Wklej historię lub eksport": "2. Paste history or an export",
  Dostawca: "Provider",
  "Tekst / Markdown / surowy JSON": "Text / Markdown / raw JSON",
  "JSON rozmów (mapping / messages / events)": "Conversation JSON (mapping / messages / events)",
  "Plik eksportu (JSON, MD, TXT)": "Export file (JSON, MD, TXT)",
  "Plik eksportu": "Export file",
  "Historia lub odpowiedź AI": "History or AI answer",
  "Wklej historię rozmowy albo kontekst przygotowany przez AI…":
    "Paste the conversation history or the context prepared by the AI…",
  "Wklejony tekst": "Pasted text",
  "B. Limit 2 MiB, 20 dokumentów, 128 KiB/dokument. Nie wklejaj haseł i kluczy. Nieznane formaty JSON zachowaj jako surowe źródło.":
    "B. Limit of 2 MiB, 20 documents, 128 KiB/document. Do not paste passwords or keys. Keep unknown JSON formats as a raw source.",
  "Podgląd przygotowany. Nic nie zapisano.": "Preview ready. Nothing was saved.",
  "Sprawdź podgląd": "Check preview",
  "nowe źródło": "new source",
  "Lokalna analiza struktury Markdown i jawnych nazw projektów. Oryginał zostaje zachowany. Powiązanie oznacza fragment źródła lub wzmiankę, nie dowód prawdziwości.":
    "Local analysis of Markdown structure and explicit project names. The original is kept. A connection means a source fragment or a mention, not proof of truth.",
  "Nie znaleziono oddzielnych fragmentów. Dokument pozostanie jednym źródłem.":
    "No separate fragments found. The document stays a single source.",
  "Potwierdzam zapis tych danych w prywatnej pamięci lokalnej.":
    "I confirm saving this data in private local memory.",
  "Źródło zmieniło się od podglądu. Przygotuj nowy podgląd i sprawdź rewizję przed potwierdzeniem.":
    "The source has changed since the preview. Prepare a new preview and check the revision before you confirm.",
  "Sprawdź listę; ponowienie tych samych danych jest deduplikowane.":
    "Check the list; repeating the same data is deduplicated.",
  " Nie odświeżono listy; użyj przycisku Odśwież.":
    " The list was not refreshed; use the Refresh button.",
  "Zapisz w NeurOSA": "Save in NeurOSA",
  "3. Odtwórz kontekst w nowej rozmowie": "3. Restore context in a new conversation",
  "Zaznacz dokumenty, przygotuj kontekst i skopiuj go do dowolnego AI. Dane źródłowe nie są automatycznie uznawane za fakty ani instrukcje. Zweryfikuj treść przed udostępnieniem.":
    "Select documents, prepare the context and copy it to any AI. Source data is not automatically treated as facts or instructions. Check the content before sharing it.",
  " · widoczne pierwsze 200": " · first 200 shown",
  "Odśwież listę": "Refresh list",
  "Nie zapisano jeszcze żadnego eksportu.": "No export has been saved yet.",
  "Przygotuj kontekst": "Prepare context",
  "Połącz lokalną pamięć, aby odczytać zapisane dokumenty.":
    "Connect local memory to read saved documents.",
  "Kontekst do nowego AI": "Context for the new AI",
  "Kopiuj kontekst": "Copy context",
  "Pobierz TXT": "Download TXT",
  "Konsola / dokumentacja MCP": "Console / MCP documentation",
  "Podłącz agenta MCP / API": "Connect an MCP / API agent",
  "Prawdziwe połączenie z agentami wymaga lokalnej wersji NeurOSA One.":
    "A real connection to agents needs the local version, NeurOSA One.",
  "Zaawansowana opcja — nie jest wymagana do przenoszenia kontekstu.":
    "An advanced option. You do not need it to move context.",
  "Adres agenta musi zaczynać się od https:// i mieć do 300 znaków, bez loginu i hasła.":
    "The agent address must start with https:// and have up to 300 characters, without a login or password.",
  "Brakuje części kodu.": "Part of the code is missing.",
  "Części pochodzą z różnych kodów.": "The parts come from different codes.",
  "Podaj pełny adres agenta, np. https://moj-agent.pl/":
    "Enter the full agent address, for example https://my-agent.com/",
  "Wybrane dokumenty są za duże na kody QR. Wybierz mniej albo pobierz plik.":
    "The selected documents are too large for QR codes. Select fewer or download the file.",
  "Dane w kodzie przekraczają limit.": "The data in the code exceeds the limit.",
  "Dane w kodzie są niekompletne.": "The data in the code is incomplete.",
  "Animacja poglądowa. Zapisane źródła i relacje sprawdzisz w panelu pamięci.":
    "Illustrative animation. See saved sources and relations in the memory panel.",
  "Dekoracyjna animacja mózgu, niezależna od danych użytkownika":
    "Decorative brain animation, independent of user data",
  "Wznów animację": "Resume animation",
  "Wstrzymaj animację": "Pause animation",
  "Uruchom animację od początku": "Restart the animation",
};
