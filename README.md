# MOT Annotation Platform

独立部署的简化 MOT 标注平台。支持标准 MOT TXT/CSV 与 FootballAI canonical JSON，提供视频同步、逐帧浏览、ID 修正、球员/足球框拖动与缩放、撤销和 MOT/JSON 导出。

## 本地运行

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000

cd frontend
npm install
npm run dev
```

打开 Vite 地址后选择视频和标注文件即可。标注保存在 `backend/data/<task-id>/annotations.json`。

当前 bbox 使用视频像素坐标 `x,y,w,h`；ID 修改默认作用于当前帧。界面保留了“当前帧到结束/自定义范围”选择项，范围传播逻辑将在后续版本扩展为可配置起止帧。
