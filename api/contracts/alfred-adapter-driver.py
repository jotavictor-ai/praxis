#!/usr/bin/env python3
"""Apoio da prova de ponta a ponta do Alfred: chama o dispatch de verdade do adaptador contra a API de teste.

Só para teste. Carrega o adaptador de PRAXIS_ALFRED_ADAPTER e troca, no módulo carregado (o arquivo
não muda), o endereço, o arquivo da chave e a pasta do registro de idempotência:
  PRAXIS_TEST_API_BASE   http://127.0.0.1:<porta> da API de teste (a porta de produção é recusada)
  PRAXIS_TEST_API_KEY    chave da API de teste
  PRAXIS_TEST_WORK_DIR   pasta temporária (chave e registro moram nela)
Entrada (stdin): lista JSON de chamadas {operation, payload, dry_run, request_id}.
Saída (stdout): lista JSON com o resultado de cada uma, na ordem.
"""
import importlib.util
import json
import os
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True  # Nada de __pycache__ ao lado do adaptador.
PRODUCTION_PORT = '18556'


def fail(message):
    print(message, file=sys.stderr)
    sys.exit(2)


def main():
    adapter = Path(os.environ.get('PRAXIS_ALFRED_ADAPTER', '')).resolve()
    base = os.environ.get('PRAXIS_TEST_API_BASE', '')
    key = os.environ.get('PRAXIS_TEST_API_KEY', '')
    work = Path(os.environ.get('PRAXIS_TEST_WORK_DIR', '')).resolve()
    match = re.fullmatch(r'http://127\.0\.0\.1:(\d{2,5})', base)
    if not match or match.group(1) == PRODUCTION_PORT:
        fail('endereço recusado: só a API de teste em 127.0.0.1, nunca a porta de produção')
    if not adapter.is_file():
        fail('adaptador não encontrado')
    if not work.is_dir() or work == adapter.parent or adapter.parent in work.parents:
        fail('pasta de trabalho inválida: precisa existir e ficar fora da pasta do adaptador')
    if not re.fullmatch(r'[A-Za-z0-9._~+/=:-]{8,4096}', key):
        fail('chave de teste inválida')
    token = work / 'token.env'
    if not token.exists():
        fd = os.open(token, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as stream:
            stream.write('FORJA_API_KEY=' + key + '\n')
    spec = importlib.util.spec_from_file_location('praxis_adapter_e2e', adapter)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.BASE_URL = base
    module.TOKEN_FILE = token
    module.STATE_DIR = work / 'state'
    calls = json.load(sys.stdin)
    results = [module.dispatch(call['operation'], call.get('payload', {}), call.get('dry_run', True), call.get('request_id', ''))
               for call in calls]
    json.dump(results, sys.stdout, ensure_ascii=False)


if __name__ == '__main__':
    main()
