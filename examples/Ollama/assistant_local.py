"""Assistant de bureau local pour Black Hole. Aucun message enregistré sur disque."""

from functools import lru_cache
from queue import Empty, Queue
from threading import Thread

import ollama


@lru_cache(maxsize=1)
def connexion():
    client = ollama.Client(host="http://127.0.0.1:11434", timeout=150, trust_env=False)
    modeles = [m.model for m in client.list().models
               if m.model and m.details and m.details.format == "gguf"
               and "cloud" not in m.model.lower()]
    if not modeles:
        raise RuntimeError("Aucun modèle local disponible dans Ollama.")
    nom = next((m for m in modeles if "nemotron" in m.lower()), modeles[0])
    return client, nom


def repondre(question, historique):
    client, nom = connexion()
    messages = [
        {"role": "system", "content": "Tu es mon assistant de bureau. Réponds en français, simplement et brièvement."},
        *historique[-8:],
        {"role": "user", "content": question},
    ]
    for morceau in client.chat(model=nom, messages=messages, stream=True,
                               think=False if "nemotron" in nom.lower() else None,
                               options={"num_ctx": 4096, "num_predict": 512}):
        if morceau.message.content:
            yield morceau.message.content


def demander(question):
    return "".join(repondre(question, []))


def discuter():
    # La console de Black Hole est en lecture seule. La saisie se fait ici.
    import tkinter as tk
    from tkinter.scrolledtext import ScrolledText

    fenetre = tk.Tk()
    fenetre.title("Black Hole · Ollama")
    fenetre.geometry("680x510")
    fenetre.minsize(385, 280)
    fenetre.configure(bg="#191a1e", padx=16, pady=14)
    etat = tk.StringVar(value="Ollama local · Écris un message pour commencer")
    tk.Label(fenetre, textvariable=etat, fg="#85f1da", bg="#191a1e",
             font=("Segoe UI", 11), anchor="w").pack(fill="x", pady=(0, 10))
    journal = ScrolledText(fenetre, wrap="word", state="disabled", padx=14, pady=10,
                           bg="#23252b", fg="#eceef3", borderwidth=0, font=("Segoe UI", 11))
    journal.tag_configure("titre", foreground="#ffcb91", font=("Segoe UI", 10, "bold"))
    barre = tk.Frame(fenetre, bg="#191a1e")
    barre.pack(side="bottom", fill="x", pady=(12, 0))
    journal.pack(fill="both", expand=True)
    saisie = tk.Entry(barre, bg="#292b32", fg="#ffffff", insertbackground="#ffffff",
                      relief="flat", font=("Segoe UI", 12))
    saisie.pack(side="left", fill="x", expand=True, ipady=8, padx=(0, 10))
    historique = []
    file = Queue()

    def afficher(texte, style=""):
        journal.configure(state="normal")
        journal.insert("end", texte, style)
        journal.see("end")
        journal.configure(state="disabled")

    def calculer(question):
        try:
            _, nom = connexion()
            file.put(("modele", nom))
            morceaux = []
            for morceau in repondre(question, historique):
                morceaux.append(morceau)
                file.put(("texte", morceau))
            reponse = "".join(morceaux)
            if not reponse.strip():
                raise RuntimeError("Le modèle a renvoyé une réponse vide.")
            historique.extend([{"role": "user", "content": question},
                               {"role": "assistant", "content": reponse}])
            del historique[:-8]
        except ConnectionError:
            file.put(("erreur", "Ouvre Ollama dans Windows, puis renvoie ton message."))
        except Exception as erreur:
            file.put(("erreur", str(erreur)))
        finally:
            file.put(("fin", ""))

    def recevoir():
        try:
            while True:
                nature, contenu = file.get_nowait()
                if nature == "fin":
                    afficher("\n\n")
                    envoyer.configure(state="normal")
                    saisie.focus_set()
                    return
                if nature == "modele":
                    etat.set("Local · " + contenu.split("/")[-1])
                elif nature == "erreur":
                    afficher(contenu)
                    etat.set("Ollama · Erreur")
                else:
                    afficher(contenu)
        except Empty:
            fenetre.after(35, recevoir)

    def soumettre(event=None):
        question = saisie.get().strip()
        if not question or envoyer["state"] == "disabled":
            return
        saisie.delete(0, "end")
        envoyer.configure(state="disabled")
        etat.set("Ollama · Préparation de la réponse…")
        afficher("Toi\n", "titre")
        afficher(question + "\n\n")
        afficher("Assistant\n", "titre")
        Thread(target=calculer, args=(question,), daemon=True).start()
        recevoir()

    envoyer = tk.Button(barre, text="Envoyer", command=soumettre, bg="#ffcb91", fg="#191a1e",
                        relief="flat", font=("Segoe UI", 11, "bold"), padx=12)
    envoyer.pack(side="right")
    saisie.bind("<Return>", soumettre)
    saisie.focus_set()
    fenetre.mainloop()
