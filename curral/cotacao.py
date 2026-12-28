#!/usr/bin/env python3
"""Le o Indicador do Boi Gordo CEPEA/ESALQ e grava cotacao.json ao lado do app.
Roda todo dia util; o app so le o arquivo, entao nao precisa de chave nenhuma."""
import json, re, sys, datetime, pathlib, urllib.request

URL = "https://www.cepea.org.br/br/indicador/boi-gordo.aspx"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36"
SAIDA = pathlib.Path(__file__).with_name("cotacao.json")

def baixar():
    req = urllib.request.Request(URL, headers={"User-Agent": UA, "Accept-Language": "pt-BR"})
    with urllib.request.urlopen(req, timeout=45) as r:
        return r.read().decode("utf-8", "ignore")

def serie(html):
    i = html.find("INDICADOR DO BOI GORDO")
    if i < 0:
        raise SystemExit("pagina do CEPEA mudou: titulo do indicador nao encontrado")
    texto = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "|", html[i:i + 4000]))
    linhas = re.findall(
        r"(\d{2}/\d{2}/\d{4})[|\s]+([\d.]+,\d{2})[|\s]+(-?[\d.,]+)%[|\s]+(-?[\d.,]+)%[|\s]+([\d.]+,\d{2})",
        texto)
    if not linhas:
        raise SystemExit("pagina do CEPEA mudou: nenhuma linha de cotacao reconhecida")
    num = lambda s: float(s.replace(".", "").replace(",", "."))
    fora = []
    for data, valor, vdia, vmes, dolar in linhas:
        d, m, a = data.split("/")
        v = num(valor)
        if not (50 < v < 2000):
            continue
        fora.append({"data": f"{a}-{m}-{d}", "valor": round(v, 2),
                     "varDia": num(vdia), "varMes": num(vmes), "dolar": num(dolar)})
    return fora

def main():
    dados = serie(baixar())
    antes = {}
    if SAIDA.exists():
        try: antes = json.loads(SAIDA.read_text())
        except Exception: antes = {}
    novo = {
        "indicador": "Boi Gordo CEPEA/ESALQ (B3)",
        "praca": "Sao Paulo",
        "unidade": "R$ por arroba",
        "fonte": URL,
        "atualizado": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "serie": dados,
    }
    mudou = [x["data"] for x in dados] != [x["data"] for x in antes.get("serie", [])]
    SAIDA.write_text(json.dumps(novo, ensure_ascii=False, indent=1))
    print(("atualizado" if mudou else "sem novidade"), dados[0]["data"], "R$", dados[0]["valor"],
          "|", len(dados), "dias")
    return 0

if __name__ == "__main__":
    sys.exit(main())
