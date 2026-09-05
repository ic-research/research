"""Header-aware + recursive chunking (platform research.md §2): split on Markdown
headers first to keep chunks topically coherent, then fall back to recursive
character splitting within long sections. Target ~500-800 tokens/chunk, ~15% overlap.
"""
from dataclasses import dataclass

_CHUNK_SIZE_CHARS = 2800  # approximates 500-800 tokens at ~4 chars/token
_CHUNK_OVERLAP_CHARS = 420  # ~15% of _CHUNK_SIZE_CHARS

_HEADERS_TO_SPLIT_ON = [
    ("#", "h1"),
    ("##", "h2"),
    ("###", "h3"),
]


@dataclass
class Chunk:
    text: str
    index: int
    source_locator: str


def chunk_markdown(markdown: str) -> list[Chunk]:
    if not markdown.strip():
        return []

    from langchain_text_splitters import (
        MarkdownHeaderTextSplitter,
        RecursiveCharacterTextSplitter,
    )

    header_splitter = MarkdownHeaderTextSplitter(headers_to_split_on=_HEADERS_TO_SPLIT_ON)
    header_docs = header_splitter.split_text(markdown)

    recursive_splitter = RecursiveCharacterTextSplitter(
        chunk_size=_CHUNK_SIZE_CHARS,
        chunk_overlap=_CHUNK_OVERLAP_CHARS,
    )

    chunks: list[Chunk] = []
    for header_doc in header_docs:
        heading_path = " > ".join(
            v for k, v in header_doc.metadata.items() if k in {"h1", "h2", "h3"}
        )
        sub_texts = recursive_splitter.split_text(header_doc.page_content)
        for sub_text in sub_texts:
            if not sub_text.strip():
                continue
            chunks.append(
                Chunk(
                    text=sub_text,
                    index=len(chunks),
                    source_locator=heading_path or f"chunk {len(chunks)}",
                )
            )

    return chunks
