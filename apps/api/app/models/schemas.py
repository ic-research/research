import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, model_validator

from app.models.chat_turn import ChatTurnStatus
from app.models.document import IngestionStatus


class ProjectCreate(BaseModel):
    """POST /api/projects request body."""

    title: str = "Untitled project"


class ProjectRename(BaseModel):
    """PATCH /api/projects/{id} request body."""

    title: str


class ProjectSummary(BaseModel):
    """GET /api/projects list item and POST /api/projects response body."""

    id: uuid.UUID
    title: str
    created_at: datetime
    last_opened_at: datetime | None = None


CitationStyle = Literal["numbered", "author_year"]


class Author(BaseModel):
    """One of a paper's authors (specs/011-author-year-citations): a person,
    by family name and given names, or an organization, by its `name`."""

    family: str | None = None
    given: str | None = None
    name: str | None = None

    @model_validator(mode="after")
    def _person_or_organization(self) -> "Author":
        if bool(self.family) == bool(self.name):
            raise ValueError("an author has either a family name or an organization name")
        if self.name and self.given:
            raise ValueError("an organization has no given names")
        return self


class DocumentSummary(BaseModel):
    """GET /api/documents list item and the POST .../documents response body."""

    id: uuid.UUID
    # The projects it's in, oldest first; none for a library-only paper (spec 014).
    project_ids: list[uuid.UUID] = []
    title: str
    ingestion_status: IngestionStatus
    last_opened_at: datetime | None = None
    # None until known (never looked up or entered); [] when none are listed.
    authors: list[Author] | None = None
    year: int | None = None
    # Only on the response to an arXiv/DOI import, and only when there's
    # something to tell the researcher once — e.g. that a preprint was added
    # instead of the published version (specs/009-arxiv-doi-import, FR-009).
    import_note: str | None = None


class DocumentDetail(BaseModel):
    """GET /api/documents/{id} response body. Returned as soon as the paper exists,
    including while ingestion is still running (the original file is already on disk)."""

    id: uuid.UUID
    project_ids: list[uuid.UUID] = []
    title: str
    ingestion_status: IngestionStatus
    page_count: int
    normalized_content_url: str | None = None
    ingestion_error: str | None = None
    # The library's details (specs/014-paper-library, FR-012). authors None
    # and venue/abstract None: not looked up yet; [] / "": none known.
    authors: list[Author] | None = None
    year: int | None = None
    venue: str | None = None
    abstract: str | None = None
    doi: str | None = None
    arxiv_id: str | None = None
    created_at: datetime | None = None
    category_ids: list[uuid.UUID] = []
    # A lookup of missing details is running; fetch again to see it.
    lookup_pending: bool = False


class ProjectDetail(BaseModel):
    """GET /api/projects/{id} response body."""

    id: uuid.UUID
    title: str
    created_at: datetime
    last_opened_at: datetime | None = None
    documents: list[DocumentSummary]


class DocumentStatus(BaseModel):
    """GET /api/documents/{id}/status response body."""

    ingestion_status: IngestionStatus
    ingestion_error: str | None = None


class UploadRejected(BaseModel):
    """422 response body for an oversized/too-long upload."""

    error: str
    message: str
    limit: str | int


class NotReadyError(BaseModel):
    """409 response body when an action targets a non-ready document."""

    error: str = "not_ready"
    ingestion_status: IngestionStatus | None = None


class DocumentDetailsPatch(BaseModel):
    """PATCH /api/documents/{id}: the paper's title, authors and year
    (specs/011-author-year-citations, FR-008). Only the fields sent change;
    the original filename never does. `authors` are validated by the
    endpoint (as Author), so a mistake gets the usual error message."""

    title: str | None = None
    authors: list[Any] | None = None
    year: int | None = None
    # The library's details (specs/014-paper-library, FR-012): "" or null
    # clears venue and abstract; null or "" clears an identifier.
    venue: str | None = None
    abstract: str | None = None
    doi: str | None = None
    arxiv_id: str | None = None


class ChatImagePayload(BaseModel):
    """One attached image in a chat request."""

    image_base64: str
    image_media_type: str | None = None


class ChatRequest(BaseModel):
    """POST /api/projects/{id}/chat request body. Text, images, or both."""

    question: str = ""
    selected_text: str | None = None
    focused_document_id: uuid.UUID | None = None
    images: list[ChatImagePayload] = []
    image_base64: str | None = None
    image_media_type: str | None = None

    def collected_images(self) -> list[ChatImagePayload]:
        items = list(self.images)
        if self.image_base64:
            items.append(
                ChatImagePayload(
                    image_base64=self.image_base64,
                    image_media_type=self.image_media_type,
                )
            )
        return items


class ChatTurnRead(BaseModel):
    """One row of GET /api/projects/{id}/chat history."""

    id: uuid.UUID
    question: str
    selected_text: str | None
    answer: str | None
    status: ChatTurnStatus
    cited_chunk_ids: list[uuid.UUID]
    created_at: datetime
    image_urls: list[str] = []


class NoteProposalRead(BaseModel):
    """Embedded in GET .../note, and the response body of POST .../extend."""

    selected_passage: str
    suggestion: str


class NoteRead(BaseModel):
    """GET /api/projects/{id}/note response body."""

    note_id: uuid.UUID
    content: str
    updated_at: datetime
    pending_proposal: NoteProposalRead | None = None


class NotePatch(BaseModel):
    """PATCH /api/notes/{note_id} request body."""

    content: str


class NoteQuoteRequest(BaseModel):
    """POST /api/projects/{project_id}/notes/quote request body — a passage
    selected in a PDF, added to notes with its source recorded
    (specs/007-citations-references).
    """

    quoted_text: str
    document_id: uuid.UUID
    page: int


class ExtendRequest(BaseModel):
    """POST /api/notes/{note_id}/extend request body."""

    selected_passage: str
    selection_start: int
    selection_end: int


class EmptySelectionError(BaseModel):
    """422 response body when POST .../extend is missing a selection (FR-007)."""

    error: str = "empty_selection"
    message: str = "Select a passage in your note before asking for an extension."


class ExtendFailedError(BaseModel):
    """502 response body when the note-extender agent fails/times out (FR-011)."""

    error: str = "extend_failed"
    message: str


class ArticlePatch(BaseModel):
    """PATCH /api/articles/{id} — freeform editor autosave, and the citation
    style switch (specs/011-author-year-citations)."""

    title: str | None = None
    content: str | None = None
    citation_style: CitationStyle | None = None


class EvaluationRead(BaseModel):
    """Embedded in GET .../article, and the response body of POST .../evaluate."""

    coverage_gaps: list[str]
    unsupported_claims: list[str]
    uncited_claims: list[str] = []
    overall_assessment: str
    stale: bool


class CitationReference(BaseModel):
    """One entry in Article.references (specs/007-citations-references) —
    either attached automatically by attach_citations() (source_excerpt_id
    set) or inserted manually from the editor toolbar (source_excerpt_id
    None)."""

    number: int
    document_id: uuid.UUID
    page: int
    snippet: str
    source_excerpt_id: uuid.UUID | None = None


class ReferenceLinkRead(BaseModel):
    label: str
    url: str


class ReferenceEntryRead(BaseModel):
    """One line of the References list, already formatted for the article's
    style by app.articles.citation_style (specs/011-author-year-citations)."""

    key: str
    label: str | None = None
    text: str
    link: ReferenceLinkRead | None = None
    page: int | None = None
    document_id: str
    missing_details: bool = False
    removed: bool = False


class CitationDisplayRead(BaseModel):
    """`names`: each project paper's in-text name ("Vaswani et al., 2017"),
    which the editor turns into "(name, p. N)". `entries`: the References
    list. A cited paper missing from `names` has been removed."""

    names: dict[str, str] = {}
    entries: list[ReferenceEntryRead] = []
    # A background lookup of some papers' authors is running: fetch the
    # article again shortly to show it (specs/011, follow-up).
    lookup_pending: bool = False


class ArticleRead(BaseModel):
    """Response body for generate/get/patch/extend article endpoints."""

    id: uuid.UUID
    title: str
    content: str
    updated_at: datetime
    references: list[CitationReference] = []
    citation_style: CitationStyle = "numbered"
    citation_display: CitationDisplayRead = CitationDisplayRead()
    evaluation: EvaluationRead | None = None
    pending_proposal: NoteProposalRead | None = None


class NoNotesError(BaseModel):
    """409 response body when generating an article for a document with no notes (FR-002)."""

    error: str = "no_notes"
    message: str = "Write some notes before generating an article."


class GenerationFailedError(BaseModel):
    """502 response body when article generation/evaluation/revision fails (FR-015)."""

    error: str
    message: str


class SectionNotFoundError(BaseModel):
    """404 response body when a section-revise request names an out-of-range index (FR-014)."""

    error: str = "section_not_found"
    message: str


class DeskProject(BaseModel):
    """One project on GET /api/desk — flags avoid N+1 note/article fetches."""

    id: uuid.UUID
    title: str
    paper_count: int
    ready_count: int
    last_opened_at: datetime | None = None
    created_at: datetime
    has_notes: bool
    has_article: bool


class DeskRead(BaseModel):
    """GET /api/desk — home-page counts plus the project library."""

    projects: int
    papers: int
    ready: int
    notes_started: int
    articles_drafted: int
    items: list[DeskProject]


class CatalogModel(BaseModel):
    id: str
    label: str
    # Whether it reads images; None when unknown (specs/013, scenario 2.4).
    images: bool | None = None


class CatalogProvider(BaseModel):
    id: str
    label: str
    models: list[CatalogModel]
    # The models come from the account, live (Bedrock), not from this list.
    live: bool = False


class ProviderCatalog(BaseModel):
    chat: list[CatalogProvider]
    embedding: list[CatalogProvider]


class ProviderSources(BaseModel):
    chat_provider: str | None = None
    chat_model_name: str | None = None
    embedding_provider: str | None = None
    embedding_model_name: str | None = None
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    openrouter_api_key: str | None = None
    gemini_api_key: str | None = None
    sarvam_api_key: str | None = None
    bedrock_api_key: str | None = None
    bedrock_region: str | None = None


class ProviderSettingsRead(BaseModel):
    """GET /api/settings/providers — merged env + user overrides. Keys are masked."""

    chat_provider: str
    chat_model_name: str
    embedding_provider: str
    embedding_model_name: str
    openai_api_key_set: bool
    openai_api_key_masked: str | None = None
    anthropic_api_key_set: bool
    anthropic_api_key_masked: str | None = None
    openrouter_api_key_set: bool
    openrouter_api_key_masked: str | None = None
    gemini_api_key_set: bool
    gemini_api_key_masked: str | None = None
    sarvam_api_key_set: bool = False
    sarvam_api_key_masked: str | None = None
    bedrock_api_key_set: bool = False
    bedrock_api_key_masked: str | None = None
    bedrock_region: str | None = None
    # The regions Bedrock runs in, for the region select.
    bedrock_regions: list[str] = []
    # Which providers can be chosen: a key set (Bedrock: a key and a region).
    providers_ready: dict[str, bool] = {}
    # Whether the default model reads images; None when unknown.
    default_accepts_images: bool | None = None
    # Each AI task's model: its own, or the default's (specs/013, FR-004).
    tasks: dict[str, "TaskModelRead"] = {}
    has_user_overrides: bool
    sources: ProviderSources
    catalog: ProviderCatalog


class ProviderSettingsCreate(BaseModel):
    chat_provider: str
    chat_model_name: str
    embedding_provider: str
    embedding_model_name: str
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    openrouter_api_key: str | None = None
    gemini_api_key: str | None = None
    sarvam_api_key: str | None = None
    bedrock_api_key: str | None = None
    bedrock_region: str | None = None


class TaskModelRead(BaseModel):
    provider: str
    model: str
    accepts_images: bool | None = None
    follows_default: bool


class TaskModelWrite(BaseModel):
    provider: str
    model: str
    # From the live Bedrock list; the curated catalog answers for its own models.
    accepts_images: bool | None = None


class ProviderSettingsUpdate(BaseModel):
    """PUT /api/settings/providers — omitted fields keep their stored override.

    For API keys, omit or send \"\" to leave the saved key unchanged; send null
    to clear the user override and fall back to .env.
    """

    chat_provider: str | None = None
    chat_model_name: str | None = None
    embedding_provider: str | None = None
    embedding_model_name: str | None = None
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    openrouter_api_key: str | None = None
    gemini_api_key: str | None = None
    sarvam_api_key: str | None = None
    bedrock_api_key: str | None = None
    # null clears the override (back to .env).
    bedrock_region: str | None = None
    # Whether the default model reads images, sent with a Bedrock default.
    chat_model_accepts_images: bool | None = None
    # Per-task overrides; a task set to null follows the default again, and
    # tasks left out keep what they have.
    tasks: dict[str, TaskModelWrite | None] | None = None


class ProviderTestRequest(BaseModel):
    """POST /api/settings/providers/test: a saved task's model, or a choice not
    saved yet (provider and model), or the default when neither is given."""

    task: str | None = None
    provider: str | None = None
    model: str | None = None


class ProviderTestRead(BaseModel):
    ok: bool
    provider: str
    model: str
    latency_ms: int | None = None
    message: str | None = None


class BedrockModelRead(BaseModel):
    """One entry of a region's Bedrock models (specs/013-bedrock-models, FR-002)."""

    # What a task calls: a model ID or a cross-region inference profile ID.
    id: str
    name: str
    provider: str
    accepts_images: bool
    legacy: bool
    # None: the key couldn't check the account's access.
    available: bool | None
    reason: str | None = None
    model_id: str
    # Something to know before choosing an available model, e.g. that the
    # first call subscribes the account to the provider's terms.
    note: str | None = None


class BedrockModelsRead(BaseModel):
    """GET /api/settings/providers/bedrock/models."""

    region: str
    fetched_at: datetime
    availability_checked: bool
    chat: list[BedrockModelRead]
    embedding: list[BedrockModelRead]


class SearchResultRead(BaseModel):
    """One match in GET /api/search (specs/010-cross-project-search)."""

    kind: Literal["project", "paper", "note", "draft", "passage"]
    snippet: str
    # (start, end) offsets into `snippet` to highlight; word matches only.
    highlights: list[tuple[int, int]] = []
    match_count: int | None = None
    # The paper, for paper and passage results; the draft's title for drafts.
    document_id: uuid.UUID | None = None
    title: str | None = None
    # Passages only.
    section: str | None = None
    page: int | None = None
    similarity: float | None = None


class SearchProjectRead(BaseModel):
    id: uuid.UUID
    title: str


class SearchGroupRead(BaseModel):
    # None for the Library group: papers and passages, each paper once
    # (specs/014-paper-library). Projects' groups hold projects, notes, drafts.
    project: SearchProjectRead | None
    results: list[SearchResultRead]
    # Paper-title matches beyond the ones shown (Library group only).
    more_papers: int = 0


class MeaningErrorRead(BaseModel):
    code: str
    message: str


class MeaningStatusRead(BaseModel):
    """`ran` is true when passage results are included; `error` says why
    meaning search couldn't run (word results are returned either way)."""

    ran: bool = False
    error: MeaningErrorRead | None = None


class SearchRead(BaseModel):
    """GET /api/search response body."""

    query: str
    groups: list[SearchGroupRead]
    meaning: MeaningStatusRead


class HighlightBox(BaseModel):
    """One highlighter bar, as fractions of the page (0–1)."""

    top: float
    left: float
    width: float
    height: float


class HighlightMark(BaseModel):
    """One saved highlighter mark on a document page."""

    id: uuid.UUID
    page_number: int
    boxes: list[HighlightBox]
    color: str
    thickness: int
    # The text it marks (specs/014-paper-library, T013); None when unknown,
    # as for highlights made before it was kept.
    text: str | None = None


class HighlightsRead(BaseModel):
    """GET /api/documents/{id}/highlights response body."""

    highlights: list[HighlightMark]


class HighlightsPut(BaseModel):
    """PUT /api/documents/{id}/highlights request body — replaces the document's marks."""

    highlights: list[HighlightMark]


ProviderSettingsRead.model_rebuild()


class EmbeddingIndexRead(BaseModel):
    """One embedding model's index (specs/013-bedrock-models, FR-009 to FR-011)."""

    id: uuid.UUID
    provider: str
    model: str
    status: Literal["ready", "building", "failed", "cancelled"]
    active: bool
    documents_total: int
    documents_done: int
    # Why a build stopped.
    error: str | None = None
    # Holds every ready paper: switching to it needs no re-indexing.
    current: bool
    similarity_cutoff: float


class EmbeddingSettingsRead(BaseModel):
    """GET /api/settings/embeddings."""

    active: EmbeddingIndexRead
    # A build in progress, or the last one that stopped.
    building: EmbeddingIndexRead | None = None
    indexes: list[EmbeddingIndexRead]
    # Ready papers and their passages: what a switch to a new model re-indexes.
    papers: int
    passages: int


class EmbeddingSwitchRequest(BaseModel):
    provider: str
    model: str
    # Sent once the researcher has seen what re-indexing involves (FR-009).
    confirm: bool = False


class EmbeddingResumeRequest(BaseModel):
    index_id: uuid.UUID


class LibraryPaperRead(BaseModel):
    """One row of GET /api/library (specs/014-paper-library, FR-001, FR-010)."""

    id: uuid.UUID
    title: str
    authors: list[Author] | None = None
    year: int | None = None
    venue: str | None = None
    ingestion_status: IngestionStatus
    ingestion_error: str | None = None
    page_count: int
    created_at: datetime
    last_opened_at: datetime | None = None
    project_ids: list[uuid.UUID] = []
    category_ids: list[uuid.UUID] = []


class LibraryCategoryRead(BaseModel):
    id: uuid.UUID
    name: str
    # None for a top-level category.
    parent_id: uuid.UUID | None = None
    # Its papers, with its subcategories' papers counted once (FR-008).
    paper_count: int


class LibraryRead(BaseModel):
    """GET /api/library: every paper, and the category tree, parents first,
    each followed by its subcategories, by name."""

    papers: list[LibraryPaperRead]
    categories: list[LibraryCategoryRead]
    # Papers in no category.
    unfiled: int


class CategoryCreate(BaseModel):
    """POST /api/categories (specs/014-paper-library, FR-007). With a
    parent, a subcategory; the parent must be top-level."""

    name: str
    parent_id: uuid.UUID | None = None


class CategoryRename(BaseModel):
    name: str


class PaperCategoriesPut(BaseModel):
    """PUT /api/documents/{id}/categories: the paper's categories, all of them."""

    category_ids: list[uuid.UUID]


class PaperCategoriesRead(BaseModel):
    category_ids: list[uuid.UUID]


class CategoryPapersAdd(BaseModel):
    """POST /api/categories/{id}/papers: papers dropped onto a category."""

    document_ids: list[uuid.UUID]


class ProjectPapersAdd(BaseModel):
    """POST /api/projects/{id}/papers: library papers into a project
    (specs/014-paper-library, User Story 2)."""

    document_ids: list[uuid.UUID]


class PaperNoteRead(BaseModel):
    """GET and PUT /api/documents/{id}/note (specs/014-paper-library, FR-013).
    `updated_at` is None until something is written."""

    content: str
    updated_at: datetime | None = None


class PaperNotePut(BaseModel):
    content: str


class ImportFileListed(BaseModel):
    """A file beside the export, as the browser listed it (spec 015)."""

    path: str
    size: int
    sha256: str


class ImportCategoryRead(BaseModel):
    name: str
    # None for a top-level category.
    parent: str | None = None
    # False: the import will make it.
    exists: bool
    papers: int


class ImportFoldedRead(BaseModel):
    """A collection deeper than two levels, and where its papers go."""

    path: list[str]
    into: list[str]


class ImportEntryRead(BaseModel):
    id: uuid.UUID
    position: int
    title: str | None = None
    plan: str
    plan_reason: str | None = None
    outcome: str
    outcome_reason: str | None = None
    # The paper it became or matched.
    document_id: uuid.UUID | None = None
    doi: str | None = None
    arxiv_id: str | None = None


class ImportCountsRead(BaseModel):
    entries: int
    export_pdf: int = 0
    find_online: int = 0
    matches_library: int = 0
    matches_entry: int = 0
    cannot_import: int = 0


class ImportSummaryRead(BaseModel):
    """POST /api/imports: what an import will do, before anything is added
    (specs/015-reference-manager-import, FR-002)."""

    id: uuid.UUID
    source_name: str
    format: str
    status: str
    counts: ImportCountsRead
    # New papers that will be processed (each embedded with the configured model).
    to_process: int
    categories: list[ImportCategoryRead]
    folded: list[ImportFoldedRead]
    # Whether the export has folders; entries outside them can be filed by choice.
    has_folders: bool
    # Importable entries in no collection: these take the chosen category.
    unfiled_entries: int
    cannot_import: list[ImportEntryRead]
    # The chosen files to upload, one per entry imported from the export.
    needed_files: list[str]


class ImportStart(BaseModel):
    """POST /api/imports/{id}/start: where entries in no collection go,
    {"category_id": ...} or {"new_category": name}, or null for unfiled."""

    unfiled_target: dict[str, Any] | None = None


class ImportProgressRead(BaseModel):
    """Entries by outcome, as an import runs (FR-009)."""

    pending: int = 0
    imported: int = 0
    matched: int = 0
    not_imported: int = 0
    not_started: int = 0


class ImportListItemRead(BaseModel):
    id: uuid.UUID
    source_name: str
    format: str
    status: str
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    entries: int
    progress: ImportProgressRead


class ImportDetailRead(ImportSummaryRead):
    """GET /api/imports/{id}: the summary, progress, and every entry with
    what happened to it (the report, FR-010)."""

    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    unfiled_target: dict[str, Any] | None = None
    progress: ImportProgressRead
    entries: list[ImportEntryRead]
