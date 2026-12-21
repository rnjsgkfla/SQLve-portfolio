"""CPU-only encoder for the frozen Phase 4 artifact."""
import hashlib
import os
from functools import lru_cache
from pathlib import Path

MODEL = "BGE-M3-SQL-lora24-e9-s312"
VERSION = "rewrite-f11-v1"
DIM = 1024



@lru_cache(maxsize=1)
def encoder():
    import torch
    from safetensors.torch import load_file
    from transformers import AutoModel, PreTrainedTokenizerFast
    base = Path(os.environ["REWRITE_BGE_BASE"])
    adapter = Path(os.environ["REWRITE_BGE_ADAPTER"])
    # Use the expected digests supplied with your own local model.
    artifacts = [
        (base / "model.safetensors", os.environ["REWRITE_BGE_MODEL_SHA256"]),
        (base / "tokenizer.json", os.environ["REWRITE_BGE_TOKENIZER_SHA256"]),
        (base / "config.json", os.environ["REWRITE_BGE_CONFIG_SHA256"]),
        (adapter, os.environ["REWRITE_BGE_ADAPTER_SHA256"]),
    ]
    for path, digest in artifacts:
        with path.open("rb") as stream:
            if hashlib.file_digest(stream,"sha256").hexdigest() != digest:
                raise ValueError("BGE artifact hash mismatch")
    model = AutoModel.from_pretrained(base,local_files_only=True,use_safetensors=True).cpu().eval()
    tok = PreTrainedTokenizerFast(tokenizer_file=str(base/"tokenizer.json"),pad_token="<pad>")
    weights = load_file(adapter,device="cpu")
    with torch.no_grad():
        for i,layer in enumerate(model.encoder.layer):
            for name in ("query","value"):
                key = f"encoder.layer.{i}.attention.self.{name}."
                getattr(layer.attention.self,name).weight.add_(2*(weights[key+"B"]@weights[key+"A"]))
    return model,tok


def encode(text):
    import torch
    model,tok = encoder()
    batch = tok(text,return_tensors="pt",return_token_type_ids=False,truncation=False)
    if batch.input_ids.shape[1] > 512:
        raise ValueError("outside validated token length")
    with torch.inference_mode():
        vector = torch.nn.functional.normalize(model(**batch).last_hidden_state[:,0],dim=1)[0]
        if vector.shape != (DIM,) or not torch.isfinite(vector).all():
            raise ValueError("invalid embedding")
        return vector.tolist()
