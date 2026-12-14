# MOT Annotation Platform

一个面向足球视频多目标跟踪（MOT）的轻量级标注工作台。它提供视频与已有标注的导入、逐帧查看和编辑、轨迹管理，以及 MOT/JSON 导出能力，适合整理模型预测结果或人工修正跟踪数据。

## 功能

- 导入视频和 MOT TXT/CSV 或 JSON 标注文件
- 视频播放、逐帧浏览、跳帧和播放速度控制
- 在画面上绘制、拖动、缩放和修改边界框（`x, y, w, h`）
- 按轨迹查看断档，支持逐段或批量插值补框
- 按轨迹筛选和查看标注
- 轨迹 ID 重命名、合并、切割、删除轨迹段或整条轨迹
- 自动保存草稿，支持撤回和继续未完成任务
- 导出标准 MOT 文本或 JSON 文件

## 技术栈

- 前端：React、TypeScript、Vite
- 后端：Python、FastAPI、Uvicorn
- 数据存储：本地文件系统（任务数据保存在 `backend/data/`）

## 环境要求

- Python 3.11 或更高版本
- Node.js 18 或更高版本（推荐 Node.js 20）
- npm
- 或者 Docker Desktop（可选）

## 本地运行

### 1. 启动后端

在项目根目录执行：

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt --index-url https://pypi.org/simple
cd backend
python -m uvicorn main:app --reload --port 8000
```

Linux/macOS：

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt --index-url https://pypi.org/simple
cd backend
python -m uvicorn main:app --reload --port 8000
```

后端启动后可访问健康检查接口：<http://localhost:8000/api/health>。

> 使用 `python -m uvicorn` 可以避免虚拟环境移动后 `uvicorn` 启动器仍指向旧路径的问题。

### 2. 启动前端

另开一个终端，在项目根目录执行：

```powershell
cd frontend
npm install
npm run dev
```

然后打开 <http://localhost:5173>。Vite 会将 `/api` 请求代理到 `http://localhost:8000`。

## 使用流程

首次使用可查阅[平台操作手册](docs/平台操作手册.md)，其中包含工作台截图、按钮说明和操作步骤。

1. 打开网页后点击“导入任务”。
2. 选择一个视频文件，以及对应的 MOT/JSON 标注文件。
3. 在画面中编辑边界框或轨迹。
4. 点击“保存”提交修改，再按需导出 MOT/JSON 文件。

### 补检测框

- **手绘**。定位到要编辑的帧，点击画面上方的“绘制框”。选择新轨迹或当前选中的轨迹，在视频上拖出待确认框。拖动上、下、左、右控制点调整范围，再点“确认框”加入标注。确认后可继续绘制。
- **调整已有框**。选中框后，拖动任一边缘控制点调整对应边界。
- **插值**。点画面上的框或轨道里的轨迹名，再点“查看断档”。可以跳转查看、补齐某一段，或确认后一次补齐整条轨迹的断档。如果当前帧位于断档内，也可以直接点“补齐当前断档”。插值按断档两端的框逐帧计算位置和尺寸，只填补两端之间的缺帧。
- 每次手绘或插值都可以点击“撤回”。确认后点击“保存”。
- 轨道里原有框显示为蓝色，插值补齐的帧显示为橙色，手绘补到已有轨迹的帧显示为青绿色。点击色块可跳到该帧核对。补齐标记随任务和 JSON 一起保存。

支持的视频格式取决于浏览器，常见格式包括 MP4、WebM、MOV、AVI、MKV 和 OGV。

## 标注格式

### MOT 文本

每行至少包含以下 6 列，支持逗号或空白分隔：

```text
frame,track_id,x,y,width,height,confidence
1,7,120,80,45,100,1.0
```

导入 MOT 文本时默认帧率为 25 FPS，也可以在后端接口中传入 `fps` 参数。

### JSON

JSON 须包含 `frames` 数组。每帧可以使用 `annotations`、`visiblePlayers` 或 `entities` 字段；边界框支持 `x/y/w/h`，也支持 `bbox_xyxy`。帧号 `frame` 从 1 开始，`frame_index` 从 0 开始。示例：

```json
{
  "fps": 25,
  "frames": [
    {
      "frame": 1,
      "annotations": [
        {"track_id": "7", "x": 120, "y": 80, "w": 45, "h": 100}
      ]
    }
  ]
}
```

## Docker 运行

安装 Docker Desktop 后，在项目根目录执行：

```bash
docker compose up
```

服务地址：

- 前端：<http://localhost:5173>
- 后端：<http://localhost:8000>

停止服务：

```bash
docker compose down
```

## 数据与目录结构

```text
.
├── backend/
│   ├── main.py              # FastAPI 服务
│   ├── requirements.txt     # Python 依赖
│   └── data/                # 任务视频、标注和草稿
├── frontend/
│   ├── src/                 # React 前端源码
│   └── package.json
├── docker-compose.yml
└── requirements.txt         # 根目录依赖入口
```

任务数据会写入 `backend/data/<task-id>/`，包括源视频、`annotations.json`、草稿和导出文件。该目录通常包含较大的媒体文件，已加入 `.gitignore`，不会提交到 Git。

## 前端构建

```bash
cd frontend
npm run build
```

构建产物位于 `frontend/dist/`。当前 Docker 配置和开发流程使用 Vite 开发服务器；如需部署到生产环境，需要将该目录交给静态文件服务器，并单独部署 FastAPI 后端。

## API 概览

- `GET /api/health`：健康检查
- `POST /api/tasks/import`：导入视频和标注
- `GET /api/tasks`：列出任务
- `GET /api/tasks/{task_id}`：读取任务
- `PUT /api/tasks/{task_id}/frames/{frame}`：保存单帧标注
- `GET /api/tasks/{task_id}/export?format=mot|json`：导出标注

完整接口定义可直接查看运行中的 FastAPI 文档：<http://localhost:8000/docs>。

## 许可

如果你准备公开发布项目，请根据实际情况补充许可证文件（例如 MIT License）。
