"""Unit tests for the article-writer graph's nodes — asserts state shape and
status transitions, never the model's actual generated wording (Principle VI)."""
from unittest.mock import AsyncMock, MagicMock, patch


async def test_generate_node_populates_title_and_sections():
    from app.agents.article_writer.graph import _GenerateResponse, _SectionOutput, generate_node

    fake_response = _GenerateResponse(
        title="Understanding Attention",
        sections=[_SectionOutput(heading="Overview", content="Attention focuses on relevant tokens.")],
    )
    fake_model = MagicMock()
    fake_model.with_structured_output.return_value.ainvoke = AsyncMock(return_value=fake_response)

    with patch("app.agents.article_writer.graph.get_chat_model", return_value=fake_model):
        state = {"notes_content": "Attention lets the model focus.", "title": None, "sections": None,
                  "status": "pending", "error": None}
        result = await generate_node(state)

    assert result["status"] == "complete"
    assert result["title"] == "Understanding Attention"
    assert len(result["sections"]) == 1
    assert result["sections"][0]["heading"] == "Overview"


async def test_run_article_writer_marks_failed_on_model_error(monkeypatch):
    from app.agents.article_writer import graph as graph_module

    async def failing_generate(state):
        raise RuntimeError("provider unavailable")

    monkeypatch.setattr(graph_module, "generate_node", failing_generate)
    graph_module._generate_graph = None

    result = await graph_module.run_article_writer("some notes")

    assert result["status"] == "failed"
    assert result["error"]
    assert result["title"] is None

    graph_module._generate_graph = None


async def test_revise_section_node_returns_replacement_for_only_that_section():
    from app.agents.article_writer.graph import _SectionOutput, revise_section_node

    fake_response = _SectionOutput(heading="Intro", content="A punchier introduction.")
    fake_model = MagicMock()
    fake_model.with_structured_output.return_value.ainvoke = AsyncMock(return_value=fake_response)

    with patch("app.agents.article_writer.graph.get_chat_model", return_value=fake_model):
        state = {
            "notes_content": "notes",
            "article_title": "Draft",
            "article_sections": [
                {"heading": "Intro", "content": "Original intro."},
                {"heading": "Body", "content": "Original body."},
            ],
            "section_index": 0,
            "instruction": "make it punchier",
            "section": None,
            "status": "pending",
            "error": None,
        }
        result = await revise_section_node(state)

    assert result["status"] == "complete"
    assert result["section"] == {"heading": "Intro", "content": "A punchier introduction."}
    # the node's output never touches article_sections directly — only the
    # API layer applies `section` to the target index (FR-013).
    assert result["article_sections"][1]["content"] == "Original body."


async def test_run_revise_section_marks_failed_on_model_error(monkeypatch):
    from app.agents.article_writer import graph as graph_module

    async def failing_revise(state):
        raise RuntimeError("timeout")

    monkeypatch.setattr(graph_module, "revise_section_node", failing_revise)
    graph_module._revise_section_graph = None

    result = await graph_module.run_revise_section(
        "notes", "title", [{"heading": "H", "content": "C"}], 0, None
    )

    assert result["status"] == "failed"
    assert result["section"] is None

    graph_module._revise_section_graph = None
