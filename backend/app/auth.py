from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .config import settings
from .database import get_db, get_user_by_id, get_user_by_username, utc_now_iso
from .security import (
    create_access_token,
    decode_access_token,
    get_client_ip,
    hash_password,
    rate_limiter,
    verify_password,
)

router = APIRouter(prefix="/api", tags=["auth-admin"])


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=6, max_length=128)


class CreateUserRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=50, pattern=r"^[a-zA-Z0-9_.-]+$")
    display_name: str = Field(..., min_length=1, max_length=80)
    password: str = Field(..., min_length=6, max_length=128)
    role: str = Field(default="member", pattern=r"^(admin|member)$")


class UpdateUserRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=80)
    password: str | None = Field(default=None, min_length=6, max_length=128)
    role: str | None = Field(default=None, pattern=r"^(admin|member)$")
    is_active: bool | None = None


def _extract_token(request: Request) -> str:
    cookie_token = request.cookies.get(settings.AUTH_COOKIE_NAME)
    if cookie_token:
        return cookie_token
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")


def get_current_user(request: Request) -> dict[str, Any]:
    token = _extract_token(request)
    payload = decode_access_token(token)
    user_id = int(payload["sub"])
    user = get_user_by_id(user_id)
    if not user or not user["is_active"]:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account disabled or not found")
    return user


def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user["role"] != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")
    return user


@router.post("/auth/login")
def login(body: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
    rate_limiter.check(f"login:{get_client_ip(request)}", limit=15, window_seconds=60)
    user = get_user_by_username(body.username)
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
    if not user["is_active"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is disabled")

    with get_db() as conn:
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (utc_now_iso(), user["id"]))

    token = create_access_token(user["id"], user["username"], user["role"])
    response.set_cookie(
        key=settings.AUTH_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.JWT_EXPIRE_DAYS * 86400,
        path="/",
    )
    return {
        "user": {
            "id": user["id"],
            "username": user["username"],
            "display_name": user["display_name"],
            "role": user["role"],
        }
    }


@router.post("/auth/logout")
def logout(response: Response) -> dict[str, bool]:
    response.delete_cookie(key=settings.AUTH_COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/auth/me")
def me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


@router.post("/auth/change-password")
def change_password(
    body: ChangePasswordRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, bool]:
    full_user = get_user_by_username(user["username"])
    if not full_user or not verify_password(body.current_password, full_user["password_hash"]):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    with get_db() as conn:
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(body.new_password), user["id"]),
        )
    return {"ok": True}


# === Download History (Own + Admin Team View + CSV Export) ===

def _build_history_where(
    user_id: int | None = None,
    username: str | None = None,
    platform: str | None = None,
    status_filter: str | None = None,
    search: str | None = None,
    include_username_search: bool = False,
) -> tuple[str, list[Any]]:
    clauses: list[str] = ["1=1"]
    params: list[Any] = []
    if user_id is not None:
        clauses.append("user_id = ?")
        params.append(user_id)
    if username and username != "all":
        clauses.append("username = ?")
        params.append(username)
    if platform and platform != "all":
        clauses.append("platform = ?")
        params.append(platform)
    if status_filter and status_filter != "all":
        clauses.append("status = ?")
        params.append(status_filter)
    if search and search.strip():
        q = f"%{search.strip()}%"
        if include_username_search:
            clauses.append("(title LIKE ? OR url LIKE ? OR username LIKE ?)")
            params.extend([q, q, q])
        else:
            clauses.append("(title LIKE ? OR url LIKE ?)")
            params.extend([q, q])
    return " AND ".join(clauses), params


def _safe_csv_cell(value: Any) -> str:
    """Prevent CSV formula injection in Excel when exporting user-supplied titles/URLs."""
    text = "" if value is None else str(value)
    if text.startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + text
    return text


def _stream_history_csv(where_sql: str, params: list[Any], filename: str) -> StreamingResponse:
    def _iter_csv():
        # UTF-8 BOM so Microsoft Excel renders Thai text cleanly on double-click
        yield "\ufeff"
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "ID",
                "Job ID",
                "Username",
                "Platform",
                "Title",
                "URL",
                "Media Type",
                "Format",
                "Segments",
                "Files",
                "Size (Bytes)",
                "Status",
                "Error",
                "Created At (UTC)",
                "Completed At (UTC)",
            ]
        )
        yield buf.getvalue()
        buf.seek(0)
        buf.truncate(0)

        with get_db() as conn:
            cur = conn.execute(
                f"""
                SELECT id, job_id, username, platform, title, url, media_type,
                       format_label, segments_json, file_count, total_size_bytes,
                       status, error_message, created_at, completed_at
                FROM download_history
                WHERE {where_sql}
                ORDER BY id DESC
                LIMIT 50000
                """,
                params,
            )
            while True:
                batch = cur.fetchmany(500)
                if not batch:
                    break
                for row in batch:
                    writer.writerow([_safe_csv_cell(row[col]) for col in range(15)])
                yield buf.getvalue()
                buf.seek(0)
                buf.truncate(0)

    return StreamingResponse(
        _iter_csv(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/history")
def list_my_history(
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    platform: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    where_sql, params = _build_history_where(
        user_id=user["id"],
        platform=platform,
        status_filter=status_filter,
        search=search,
    )
    with get_db() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM download_history WHERE {where_sql}", params).fetchone()[0]
        rows = conn.execute(
            f"""
            SELECT * FROM download_history
            WHERE {where_sql}
            ORDER BY id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()
    return {"total": total, "limit": limit, "offset": offset, "items": [dict(r) for r in rows]}


@router.get("/history/export")
def export_my_history_csv(
    platform: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
) -> StreamingResponse:
    where_sql, params = _build_history_where(
        user_id=user["id"],
        platform=platform,
        status_filter=status_filter,
        search=search,
    )
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    return _stream_history_csv(where_sql, params, f"my_download_history_{stamp}.csv")


# === Admin Endpoints ===

@router.get("/admin/users")
def admin_list_users(_: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT u.id, u.username, u.display_name, u.role, u.is_active, u.created_at, u.last_login_at,
                   COUNT(h.id) AS download_count
            FROM users u
            LEFT JOIN download_history h ON h.user_id = u.id
            GROUP BY u.id
            ORDER BY u.id ASC
            """
        ).fetchall()
    return {"users": [dict(r) for r in rows]}


@router.post("/admin/users", status_code=201)
def admin_create_user(
    body: CreateUserRequest,
    _: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    if get_user_by_username(body.username):
        raise HTTPException(status_code=409, detail="Username already exists")
    now = utc_now_iso()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO users (username, display_name, password_hash, role, is_active, created_at)
            VALUES (?, ?, ?, ?, 1, ?)
            """,
            (body.username.strip(), body.display_name.strip(), hash_password(body.password), body.role, now),
        )
        new_id = cur.lastrowid
    return {"user": get_user_by_id(int(new_id))}


@router.patch("/admin/users/{user_id}")
def admin_update_user(
    user_id: int,
    body: UpdateUserRequest,
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    target = get_user_by_id(user_id)
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if user_id == admin["id"] and body.is_active is False:
        raise HTTPException(status_code=400, detail="Cannot deactivate your own admin account")
    if user_id == admin["id"] and body.role == "member":
        raise HTTPException(status_code=400, detail="Cannot demote your own admin account")

    fields: list[str] = []
    values: list[Any] = []
    if body.display_name is not None:
        fields.append("display_name = ?")
        values.append(body.display_name.strip())
    if body.password is not None:
        fields.append("password_hash = ?")
        values.append(hash_password(body.password))
    if body.role is not None:
        fields.append("role = ?")
        values.append(body.role)
    if body.is_active is not None:
        fields.append("is_active = ?")
        values.append(1 if body.is_active else 0)

    if fields:
        values.append(user_id)
        with get_db() as conn:
            conn.execute(f"UPDATE users SET {', '.join(fields)} WHERE id = ?", values)

    return {"user": get_user_by_id(user_id)}


@router.delete("/admin/users/{user_id}")
def admin_delete_user(
    user_id: int,
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, bool]:
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="Cannot delete your own admin account")
    target = get_user_by_id(user_id)
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    with get_db() as conn:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
    return {"ok": True}


@router.get("/admin/history")
def admin_list_team_history(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    username: str | None = None,
    platform: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = None,
    _: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    where_sql, params = _build_history_where(
        username=username,
        platform=platform,
        status_filter=status_filter,
        search=search,
        include_username_search=True,
    )
    with get_db() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM download_history WHERE {where_sql}", params).fetchone()[0]
        rows = conn.execute(
            f"""
            SELECT * FROM download_history
            WHERE {where_sql}
            ORDER BY id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()
    return {"total": total, "limit": limit, "offset": offset, "items": [dict(r) for r in rows]}


@router.get("/admin/history/export")
def admin_export_team_history_csv(
    username: str | None = None,
    platform: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = None,
    _: dict[str, Any] = Depends(require_admin),
) -> StreamingResponse:
    where_sql, params = _build_history_where(
        username=username,
        platform=platform,
        status_filter=status_filter,
        search=search,
        include_username_search=True,
    )
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    return _stream_history_csv(where_sql, params, f"team_download_history_{stamp}.csv")
