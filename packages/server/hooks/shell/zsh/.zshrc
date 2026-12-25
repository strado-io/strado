# Loaded only for an interactive shell inside a Strado Shell tab. Source the
# user's real config first, then make the scoped agent launchers authoritative.
_strado_zdotdir=${ZDOTDIR}
if [[ -n ${STRADO_USER_ZDOTDIR:-} && -r ${STRADO_USER_ZDOTDIR}/.zshrc ]]; then
  ZDOTDIR=${STRADO_USER_ZDOTDIR}
  source "${STRADO_USER_ZDOTDIR}/.zshrc"
fi

export PATH="${STRADO_AGENT_BIN_DIR}:${PATH}"

# macOS /etc/zshrc points HISTFILE at ${ZDOTDIR:-$HOME}, which is Strado's own
# hooks directory here: aim it back at the user's profile, unless their config
# chose a file. Not exported, so a bash started here does not write into it.
if [[ -z ${HISTFILE:-} || ${HISTFILE} == ${_strado_zdotdir}/* ]]; then
  HISTFILE="${STRADO_USER_ZDOTDIR:-${HOME}}/.zsh_history"
fi
unset _strado_zdotdir
