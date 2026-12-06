"""Validação dos arquivos SQLite da Praxis e registro do resultado da execução."""
import gzip
import json
from contextlib import closing
from datetime import datetime
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile
import zlib


TABELAS = ("tasks", "habits", "finance_transactions")


def contagens(db):
    tabelas = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not set(TABELAS) <= tabelas:
        raise ValueError("Faltam tabelas centrais no banco.")
    return {tabela: db.execute(f'SELECT COUNT(*) FROM "{tabela}"').fetchone()[0] for tabela in TABELAS}


def abrir_leitura(arquivo):
    return closing(sqlite3.connect(arquivo.resolve().as_uri() + "?mode=ro", uri=True))


def verificar(arquivo):
    with tempfile.TemporaryDirectory(prefix="praxis-verificar-") as pasta:
        copia = Path(pasta) / "restaurado.db"
        with gzip.open(arquivo, "rb") as origem, copia.open("wb") as destino:
            try:
                shutil.copyfileobj(origem, destino)
            except (gzip.BadGzipFile, EOFError, zlib.error) as erro:
                raise ValueError("O arquivo gzip está corrompido.") from erro
        with abrir_leitura(copia) as db:
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("O banco restaurado falhou na verificação de integridade.")
            return contagens(db)


def comparar(arquivo, banco):
    copia = verificar(arquivo)
    with abrir_leitura(banco) as db:
        db.execute("BEGIN")
        atual = contagens(db)
    print("Tabela\tBackup\tAtual\tDiferença (atual menos backup)")
    for tabela in TABELAS:
        print(f"{tabela}\t{copia[tabela]}\t{atual[tabela]}\t{atual[tabela] - copia[tabela]:+d}")


def rotacionar(diarios, faixas, prefixo):
    # O timestamp do nome sobrevive a cópias de disco. Um segundo ensaio no
    # mesmo dia substitui só aquele período, sem gastar a vaga de outro dia.
    nomes = re.escape(prefixo) if prefixo else r"(?:praxis|forja)"
    padrao = re.compile(nomes + r"-(\d{8}_\d{6})\.db\.gz")
    for pasta, limite, largura in [(Path(diarios), 7, 8), (Path(faixas) / "weekly", 4, 8),
                                   (Path(faixas) / "monthly", 12, 6)]:
        arquivos = []
        for arquivo in pasta.iterdir():
            nome = padrao.fullmatch(arquivo.name)
            if nome and arquivo.is_file():
                arquivos.append((nome[1], arquivo))
        periodos = set()
        for data, arquivo in sorted(arquivos, reverse=True):
            periodo = data[:largura]
            if periodo in periodos or len(periodos) >= limite:
                arquivo.unlink()
            else:
                periodos.add(periodo)


def registrar(pasta, destino, origem, nome, contas, motivo):
    trabalho, diretorio = Path(pasta), Path(destino)
    meta = diretorio / "last-backup.json"
    agora = datetime.now().astimezone().isoformat(timespec="seconds")
    sucesso = not motivo
    ultimo = agora
    if not sucesso:
        try:
            anterior = json.loads(meta.read_text())
        except (OSError, ValueError):
            anterior = {}
        ultimo = anterior.get("last_success_at") if anterior.get("verified") is False else anterior.get("at")
    principal = trabalho / "contagens.json"
    contadas = {arquivo.stem: json.loads(arquivo.read_text()) for arquivo in (trabalho / "contagens").glob("*.json")
                if arquivo.stat().st_size}
    dados = {
        "at": agora, "daily": nome if sucesso else None, "backup_dir": destino, "source": origem,
        "bytes": (diretorio / "daily" / nome).stat().st_size if sucesso else None,
        "verified": sucesso, "reason": motivo or None, "last_success_at": ultimo,
        "counts": json.loads(principal.read_text()) if principal.exists() and principal.stat().st_size else None,
        "user_databases": int(contas), "user_counts": contadas,
    }
    temporario = trabalho / "meta.json"
    temporario.write_text(json.dumps(dados, ensure_ascii=False) + "\n")
    temporario.replace(meta)


if __name__ == "__main__":
    try:
        if sys.argv[1] == "verificar":
            print(json.dumps(verificar(Path(sys.argv[2]))))
        elif sys.argv[1] == "comparar":
            comparar(Path(sys.argv[2]), Path(sys.argv[3]))
        elif sys.argv[1] == "rotacionar":
            rotacionar(*sys.argv[2:])
        elif sys.argv[1] == "registrar":
            registrar(*sys.argv[2:])
        else:
            sys.exit("Operação desconhecida.")
    except sqlite3.DatabaseError:
        sys.exit("Não foi possível ler um banco SQLite íntegro.")
    except (OSError, ValueError) as erro:
        sys.exit(str(erro))
