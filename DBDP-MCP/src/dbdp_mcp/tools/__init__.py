"""Tool sets offered by a session. Each wraps the agents' own tool functions (DBDP-Agent) without changing them.

A tool set has:
  definitions                 tool definitions in the agents' format ({"type": "function", "function": {...}}),
                              in the order the agent offers them
  open() / close() / cancel() target database connection
  call(name, args, call_id)   -> (result, meta): result is what the model may see; meta holds values only the agent
                              uses (never the model), returned in the MCP result's _meta
"""
