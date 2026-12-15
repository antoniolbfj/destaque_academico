# Instalador e banco de dados

Sempre que o banco de dados mudar, por menor que seja a alteração, atualize a rotina do instalador na mesma tarefa.

- Mantenha a criação de novas bases, a migração das existentes e a verificação da instalação compatíveis com a estrutura usada pela aplicação.
- Para mudanças de estrutura, atualize a versão do esquema em `Config.js` e as definições correspondentes em `InstallationSchema.js`.
- Teste a instalação em uma base vazia e a atualização de uma base anterior com dados. Verifique se repetir a atualização preserva os registros e não duplica colunas ou abas.
